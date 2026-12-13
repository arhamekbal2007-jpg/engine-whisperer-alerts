export const ENGINE_IDS = [1, 2, 3, 4, 5] as const;

export type EngineId = (typeof ENGINE_IDS)[number];
export type HealthStatus = "healthy" | "warning" | "critical";
export type EventKind = "info" | "warning" | "critical";
export type SensorMetric = "coreTemp" | "fanSpeed" | "pressure";

export interface SensorReading {
  cycle: number;
  elapsedSeconds: number;
  coreTemp: number;
  fanSpeed: number;
  pressure: number;
}

export interface HealthPoint {
  cycle: number;
  health: number;
}

export interface EngineEvent {
  id: string;
  cycle: number;
  timestamp: string;
  kind: EventKind;
  message: string;
}

export interface EngineState {
  engineId: EngineId;
  cycle: number;
  health: number;
  rul: number;
  status: HealthStatus;
  currentReading: SensorReading;
  sensorHistory: SensorReading[];
  healthHistory: HealthPoint[];
  events: EngineEvent[];
  running: boolean;
  failed: boolean;
  alertDismissed: boolean;
  faultDamage: number;
  randomState: number;
}