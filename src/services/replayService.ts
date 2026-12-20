import {
  adaptReplayCycleToReading,
  adaptStatus,
  computeSensorBaseline,
  type AdaptedEngineState,
  type AdaptedSensorReading,
  type ReplayDataset,
  type ReplayMeta,
} from "@/lib/adapters";
import type { EngineListener, SensorService } from "@/services/sensorService";
import type { EngineEvent, EngineId, EventKind } from "@/types";

const SENSOR_WINDOW = 60;

export class ReplaySensorService implements SensorService {
  private dataset: ReplayDataset | null = null;
  private loadPromise: Promise<ReplayDataset> | null = null;
  private state: AdaptedEngineState = this.createInitialState(null);
  private allReadings: AdaptedSensorReading[] = [];
  private readonly listeners = new Set<EngineListener>();
  private eventSequence = 0;

  async ensureLoaded(): Promise<ReplayDataset> {
    if (this.dataset) return this.dataset;
    if (this.loadPromise) return this.loadPromise;

    const url = `${import.meta.env.BASE_URL}data/replay_engine.json`;
    this.loadPromise = fetch(url)
      .then((res) => {
        if (!res.ok) throw new Error(`Failed to load replay data (${res.status})`);
        return res.json() as Promise<ReplayDataset>;
      })
      .then((data) => {
        this.dataset = data;
        if (this.state.cycle === 0 && !this.state.running) {
          this.commit(this.createInitialState(data));
        }
        return data;
      })
      .catch((err) => {
        this.loadPromise = null;
        throw err;
      });

    return this.loadPromise;
  }

  getMeta(): ReplayMeta | null {
    return this.dataset?.meta ?? null;
  }

  isLoaded(): boolean {
    return this.dataset !== null;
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
    if (!this.dataset) {
      void this.ensureLoaded().then(() => {
        if (!this.state.running && !this.state.failed) {
          this.start(engineId);
        }
      });
      return this.state;
    }
    const label = `NASA FD001 Engine #${this.dataset.meta.engine_id} replay started`;
    return this.commit(this.withEvent({ ...this.state, running: true }, label, "info"));
  }

  pause(_engineId: EngineId) {
    if (!this.state.running) return this.state;
    return this.commit(this.withEvent({ ...this.state, running: false }, "Replay paused", "info"));
  }

  advance(_engineId: EngineId) {
    if (!this.state.running || this.state.failed || !this.dataset) return this.state;

    const nextIndex = this.state.cycle;
    const totalCycles = this.dataset.cycles.length;
    if (nextIndex >= totalCycles) {
      return this.commit({ ...this.state, running: false, failed: true });
    }

    const row = this.dataset.cycles[nextIndex];
    if (!row) {
      return this.commit({ ...this.state, running: false, failed: true });
    }
    const reading = adaptReplayCycleToReading(row);
    const nextStatus = adaptStatus(row.status);
    const nextHealth = row.health_pct;
    const failed = row.cycle >= totalCycles;

    this.allReadings = [...this.allReadings, reading];
    const sensorHistory = this.allReadings.slice(-SENSOR_WINDOW);
    const sensorBaseline = computeSensorBaseline(this.allReadings);

    let nextState: AdaptedEngineState = {
      ...this.state,
      cycle: row.cycle,
      health: nextHealth,
      rul: Math.round(row.predicted_rul),
      predictedRul: row.predicted_rul,
      trueRul: row.true_rul,
      anomalyScore: row.anomaly_score,
      isAnomaly: reading.isAnomaly ?? false,
      warmingUp: reading.warmingUp ?? false,
      status: nextStatus,
      currentReading: reading,
      sensorHistory,
      healthHistory: [...this.state.healthHistory, { cycle: row.cycle, health: nextHealth }],
      rulHistory: [
        ...(this.state.rulHistory ?? []),
        { cycle: row.cycle, predictedRul: row.predicted_rul, trueRul: row.true_rul },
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
    if (!this.state.isAnomaly && reading.isAnomaly && !reading.warmingUp) {
      nextState = this.withEvent(
        nextState,
        `Anomaly detected (score ${row.anomaly_score.toFixed(4)})`,
        "warning",
      );
    }
    if (failed) {
      nextState = this.withEvent(
        nextState,
        `Engine failure — NASA FD001 Engine #${this.dataset.meta.engine_id} end of trajectory reached`,
        "critical",
      );
    }

    return this.commit(nextState);
  }

  injectFault(_engineId: EngineId) {
    // Fault injection is disabled in NASA Replay mode.
    return this.state;
  }

  dismissAlert(_engineId: EngineId) {
    if (this.state.alertDismissed) return this.state;
    return this.commit({ ...this.state, alertDismissed: true });
  }

  reset(_engineId: EngineId) {
    this.eventSequence = 0;
    this.allReadings = [];
    return this.commit(this.createInitialState(this.dataset));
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
      id: `replay-${this.eventSequence}`,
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
