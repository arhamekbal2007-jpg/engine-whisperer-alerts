import { advanceEngine, applyFault, createInitialEngineState } from "@/lib/simulator";
import { ENGINE_IDS, type EngineEvent, type EngineId, type EngineState, type EventKind, type SensorReading } from "@/types";

export type EngineListener = (state: EngineState) => void;

export interface SensorService {
  getState(engineId: EngineId): EngineState;
  getLatestReading(engineId: EngineId): SensorReading | null;
  subscribe(engineId: EngineId, listener: EngineListener): () => void;
  getRunningEngineIds(): EngineId[];
  start(engineId: EngineId): EngineState;
  pause(engineId: EngineId): EngineState;
  advance(engineId: EngineId): EngineState;
  injectFault(engineId: EngineId): EngineState;
  dismissAlert(engineId: EngineId): EngineState;
  reset(engineId: EngineId): EngineState;
}

export class SimulatedSensorService implements SensorService {
  private readonly states = new Map<EngineId, EngineState>();
  private readonly listeners = new Map<EngineId, Set<EngineListener>>();
  private readonly eventSequences = new Map<EngineId, number>();

  constructor() {
    for (const engineId of ENGINE_IDS) {
      this.states.set(engineId, createInitialEngineState(engineId));
      this.listeners.set(engineId, new Set());
      this.eventSequences.set(engineId, 0);
    }
  }

  getState(engineId: EngineId) {
    const state = this.states.get(engineId);
    if (!state) throw new Error(`Unknown engine ${engineId}`);
    return state;
  }

  getLatestReading(engineId: EngineId) {
    return this.getState(engineId).currentReading;
  }

  subscribe(engineId: EngineId, listener: EngineListener) {
    const listeners = this.listeners.get(engineId);
    if (!listeners) throw new Error(`Unknown engine ${engineId}`);
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  getRunningEngineIds() {
    return ENGINE_IDS.filter((engineId) => this.getState(engineId).running);
  }

  start(engineId: EngineId) {
    const state = this.getState(engineId);
    if (state.running || state.failed) return state;
    return this.commit(engineId, this.withEvent({ ...state, running: true }, "Simulation started", "info"));
  }

  pause(engineId: EngineId) {
    const state = this.getState(engineId);
    if (!state.running) return state;
    return this.commit(engineId, this.withEvent({ ...state, running: false }, "Simulation paused", "info"));
  }

  advance(engineId: EngineId) {
    const state = this.getState(engineId);
    if (!state.running || state.failed) return state;

    const next = advanceEngine(state);
    let updated = next;
    if (state.status === "healthy" && next.status !== "healthy") {
      updated = this.withEvent(updated, "Warning threshold crossed — monitor engine wear", "warning");
    }
    if (state.status !== "critical" && next.status === "critical") {
      updated = this.withEvent(updated, "Critical maintenance alert triggered", "critical");
    }
    if (next.failed) updated = this.withEvent(updated, "Engine failure — service life exhausted", "critical");
    return this.commit(engineId, updated);
  }

  injectFault(engineId: EngineId) {
    const state = this.getState(engineId);
    if (state.failed) return state;
    let updated = applyFault(state);
    if (state.status !== "critical" && updated.status === "critical") {
      updated = this.withEvent(updated, "Critical maintenance alert triggered after fault injection", "critical");
    }
    updated = this.withEvent(updated, "Fault injected — abrupt degradation spike", "warning");
    return this.commit(engineId, updated);
  }

  dismissAlert(engineId: EngineId) {
    const state = this.getState(engineId);
    if (state.alertDismissed) return state;
    return this.commit(engineId, { ...state, alertDismissed: true });
  }

  reset(engineId: EngineId) {
    this.eventSequences.set(engineId, 0);
    return this.commit(engineId, createInitialEngineState(engineId));
  }

  private withEvent(state: EngineState, message: string, kind: EventKind): EngineState {
    const nextSequence = (this.eventSequences.get(state.engineId) ?? 0) + 1;
    this.eventSequences.set(state.engineId, nextSequence);
    const event: EngineEvent = {
      id: `${state.engineId}-${nextSequence}`,
      cycle: state.cycle,
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false }),
      kind,
      message,
    };
    return { ...state, events: [event, ...state.events] };
  }

  private commit(engineId: EngineId, state: EngineState) {
    this.states.set(engineId, state);
    const listeners = this.listeners.get(engineId);
    if (listeners) for (const listener of listeners) listener(state);
    return state;
  }
}