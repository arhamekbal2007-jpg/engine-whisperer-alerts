import {
  adaptApiPredictionToReading,
  adaptStatus,
  computeSensorBaseline,
  type AdaptedEngineState,
  type AdaptedSensorReading,
  type ApiConnectionStatus,
  type ApiPredictResponse,
  type ApiRawHistoryResponse,
  type ApiRawHistoryRow,
  type ReplayDataset,
  type ReplayMeta,
} from "@/lib/adapters";
import type { EngineListener, SensorService } from "@/services/sensorService";
import type { EngineEvent, EngineId, EventKind } from "@/types";

const SENSOR_WINDOW = 60;

export class ApiSensorService implements SensorService {
  readonly baseUrl: string;
  private dataset: ReplayDataset | null = null;
  private rawHistory: ApiRawHistoryRow[] = [];
  private loadPromise: Promise<void> | null = null;
  private state: AdaptedEngineState = this.createInitialState(null);
  private allReadings: AdaptedSensorReading[] = [];
  private readonly listeners = new Set<EngineListener>();
  private readonly connectionListeners = new Set<(status: ApiConnectionStatus) => void>();
  private connectionStatus: ApiConnectionStatus = "checking";
  private eventSequence = 0;
  private inFlight = false;
  private runToken = 0;
  private onApiUnavailable: ((reason: string) => void) | undefined;

  constructor(options?: { baseUrl?: string; onApiUnavailable?: (reason: string) => void }) {
    this.baseUrl = (options?.baseUrl || import.meta.env["VITE_API_URL"] || "http://localhost:8000").replace(/\/$/, "");
    this.onApiUnavailable = options?.onApiUnavailable;
  }

  setUnavailableHandler(handler: (reason: string) => void) {
    this.onApiUnavailable = handler;
  }

  getConnectionStatus(): ApiConnectionStatus {
    return this.connectionStatus;
  }

  subscribeConnection(listener: (status: ApiConnectionStatus) => void) {
    this.connectionListeners.add(listener);
    listener(this.connectionStatus);
    return () => {
      this.connectionListeners.delete(listener);
    };
  }

  async checkHealth(): Promise<boolean> {
    this.setConnectionStatus("checking");
    try {
      const res = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(4000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { status?: string; model_loaded?: boolean };
      const ok = data.status === "ok" && Boolean(data.model_loaded);
      this.setConnectionStatus(ok ? "connected" : "disconnected");
      return ok;
    } catch {
      this.setConnectionStatus("disconnected");
      return false;
    }
  }

  async ensureLoaded(): Promise<void> {
    if (this.dataset && this.rawHistory.length > 0 && this.connectionStatus === "connected") return;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      const healthy = await this.checkHealth();
      if (!healthy) {
        throw new Error(`FastAPI service unreachable at ${this.baseUrl}`);
      }

      const [replayRes, rawRes] = await Promise.all([
        fetch(`${import.meta.env.BASE_URL}data/replay_engine.json`),
        fetch(`${this.baseUrl}/replay/raw`),
      ]);
      if (!replayRes.ok) throw new Error(`Failed to load replay metadata (${replayRes.status})`);
      if (!rawRes.ok) throw new Error(`Failed to load raw history from API (${rawRes.status})`);

      this.dataset = (await replayRes.json()) as ReplayDataset;
      const rawPayload = (await rawRes.json()) as ApiRawHistoryResponse;
      this.rawHistory = rawPayload.history;

      if (this.state.cycle === 0 && !this.state.running) {
        this.commit(this.createInitialState(this.dataset));
      }
    })().finally(() => {
      this.loadPromise = null;
    });

    return this.loadPromise;
  }

  getMeta(): ReplayMeta | null {
    return this.dataset?.meta ?? null;
  }

  getState(_engineId: EngineId): AdaptedEngineState {
    return this.state;
  }

  getLatestReading(_engineId: EngineId) {
    return this.state.currentReading;
  }

  subscribe(_engineId: EngineId, listener: EngineListener) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  getRunningEngineIds(): EngineId[] {
    return this.state.running ? [this.state.engineId] : [];
  }

  start(engineId: EngineId) {
    if (this.state.running || this.state.failed) return this.state;
    const token = this.runToken;

    if (!this.dataset || this.rawHistory.length === 0 || this.connectionStatus !== "connected") {
      void this.ensureLoaded()
        .then(() => {
          if (token !== this.runToken) return;
          if (!this.state.running && !this.state.failed) {
            this.start(engineId);
          }
        })
        .catch((err) => {
          if (token !== this.runToken) return;
          this.handleFailure(err instanceof Error ? err.message : "Live API unavailable");
        });
      return this.state;
    }

    const label = `Live API inference started (Engine #${this.dataset.meta.engine_id})`;
    return this.commit(this.withEvent({ ...this.state, running: true }, label, "info"));
  }

  pause(_engineId: EngineId) {
    if (!this.state.running) return this.state;
    return this.commit(this.withEvent({ ...this.state, running: false }, "Live API paused", "info"));
  }

  advance(_engineId: EngineId) {
    if (!this.state.running || this.state.failed || this.inFlight) return this.state;
    if (!this.dataset || this.rawHistory.length === 0) return this.state;

    const nextIndex = this.state.cycle;
    const totalCycles = this.dataset.cycles.length;
    if (nextIndex >= totalCycles) {
      return this.commit({ ...this.state, running: false, failed: true });
    }

    const token = this.runToken;
    const targetCycle = nextIndex + 1;
    const historySlice = this.rawHistory.slice(0, targetCycle);
    const replayRow = this.dataset.cycles[nextIndex];
    if (!replayRow) {
      return this.commit({ ...this.state, running: false, failed: true });
    }
    this.inFlight = true;

    void fetch(`${this.baseUrl}/predict`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ history: historySlice }),
      signal: AbortSignal.timeout(5000),
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`API /predict returned HTTP ${res.status}`);
        return (await res.json()) as ApiPredictResponse;
      })
      .then((pred) => {
        if (token !== this.runToken || !this.state.running) return;
        this.setConnectionStatus("connected");

        const reading = adaptApiPredictionToReading(replayRow, pred);
        const nextStatus = adaptStatus(pred.status);
        const nextHealth = pred.health_pct;
        const failed = pred.cycle >= totalCycles;

        this.allReadings = [...this.allReadings, reading];
        const sensorHistory = this.allReadings.slice(-SENSOR_WINDOW);
        const sensorBaseline = computeSensorBaseline(this.allReadings);

        let nextState: AdaptedEngineState = {
          ...this.state,
          cycle: pred.cycle,
          health: nextHealth,
          rul: Math.round(pred.predicted_rul),
          predictedRul: pred.predicted_rul,
          trueRul: replayRow.true_rul,
          anomalyScore: pred.anomaly_score,
          isAnomaly: reading.isAnomaly ?? false,
          warmingUp: pred.warming_up,
          status: nextStatus,
          currentReading: reading,
          sensorHistory,
          healthHistory: [...this.state.healthHistory, { cycle: pred.cycle, health: nextHealth }],
          rulHistory: [
            ...(this.state.rulHistory ?? []),
            { cycle: pred.cycle, predictedRul: pred.predicted_rul, trueRul: replayRow.true_rul },
          ],
          sensorBaseline,
          running: failed ? false : this.state.running,
          failed,
          alertDismissed: nextHealth >= 30 ? false : this.state.health < 30 ? this.state.alertDismissed : false,
        };

        if (this.state.status === "healthy" && nextStatus === "warning") {
          nextState = this.withEvent(nextState, "Warning threshold crossed — monitor engine wear", "warning");
        } else if (this.state.status === "warning" && nextStatus === "healthy") {
          nextState = this.withEvent(nextState, "Health recovered above 60% threshold", "info");
        }
        if (this.state.status !== "critical" && nextStatus === "critical") {
          nextState = this.withEvent(nextState, "Critical maintenance alert triggered", "critical");
        }
        if (!this.state.isAnomaly && reading.isAnomaly && !pred.warming_up) {
          nextState = this.withEvent(
            nextState,
            `Anomaly detected (score ${pred.anomaly_score.toFixed(4)})`,
            "warning",
          );
        }
        if (failed) {
          nextState = this.withEvent(
            nextState,
            `Engine failure — NASA FD001 Engine #${this.dataset?.meta.engine_id ?? 9} end of trajectory reached`,
            "critical",
          );
        }

        this.commit(nextState);
      })
      .catch((err) => {
        if (token !== this.runToken) return;
        this.handleFailure(err instanceof Error ? err.message : "Live API request failed");
      })
      .finally(() => {
        this.inFlight = false;
      });

    return this.state;
  }

  injectFault(_engineId: EngineId) {
    return this.state;
  }

  dismissAlert(_engineId: EngineId) {
    if (this.state.alertDismissed) return this.state;
    return this.commit({ ...this.state, alertDismissed: true });
  }

  reset(_engineId: EngineId) {
    this.runToken += 1;
    this.inFlight = false;
    this.eventSequence = 0;
    this.allReadings = [];
    return this.commit(this.createInitialState(this.dataset));
  }

  private handleFailure(reason: string) {
    this.setConnectionStatus("disconnected");
    if (this.state.running) {
      this.commit({ ...this.state, running: false });
    }
    this.onApiUnavailable?.(reason);
  }

  private setConnectionStatus(status: ApiConnectionStatus) {
    if (this.connectionStatus === status) return;
    this.connectionStatus = status;
    for (const listener of this.connectionListeners) {
      listener(status);
    }
  }

  private createInitialState(dataset: ReplayDataset | null): AdaptedEngineState {
    const rulCap = dataset?.meta.rul_clip ?? 125;
    const totalCycles = dataset?.meta.total_cycles ?? 201;
    const firstRow = dataset?.cycles[0];
    return {
      engineId: 1,
      cycle: 0,
      health: 100,
      rul: rulCap,
      predictedRul: rulCap,
      trueRul: rulCap,
      anomalyScore: firstRow?.anomaly_score ?? 0,
      isAnomaly: false,
      warmingUp: true,
      totalCycles,
      rulCap,
      status: "healthy",
      currentReading: {
        cycle: 0,
        elapsedSeconds: 0,
        coreTemp: firstRow?.core_temp_c ?? 606.29,
        fanSpeed: firstRow?.fan_speed_rpm ?? 2387.96,
        pressure: firstRow?.pressure_psi ?? 554.35,
        predictedRul: rulCap,
        trueRul: rulCap,
        anomalyScore: firstRow?.anomaly_score ?? 0,
        isAnomaly: false,
        warmingUp: true,
      },
      sensorHistory: [],
      healthHistory: [],
      rulHistory: [],
      sensorBaseline: null,
      events: [],
      running: false,
      failed: false,
      alertDismissed: false,
      faultDamage: 0,
      randomState: 1,
    };
  }

  private withEvent(state: AdaptedEngineState, message: string, kind: EventKind): AdaptedEngineState {
    this.eventSequence += 1;
    const event: EngineEvent = {
      id: `api-${this.eventSequence}`,
      cycle: state.cycle,
      timestamp: new Date().toLocaleTimeString([], {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false,
      }),
      kind,
      message,
    };
    return { ...state, events: [event, ...state.events] };
  }

  private commit(state: AdaptedEngineState) {
    this.state = state;
    for (const listener of this.listeners) {
      listener(state);
    }
    return state;
  }
}
