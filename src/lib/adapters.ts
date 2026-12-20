import type { EngineState, HealthStatus, SensorReading } from "@/types";

export type DataSourceMode = "replay" | "simulated" | "api";
export type ApiConnectionStatus = "checking" | "connected" | "disconnected";

export interface ReplayMeta {
  source: string;
  engine_id: number;
  total_cycles: number;
  rul_clip: number;
  sensor_mapping: Record<string, string>;
  status_thresholds: {
    healthy_min: number;
    warning_min: number;
  };
}

export interface ReplayCycleRow {
  cycle: number;
  core_temp_c: number;
  fan_speed_rpm: number;
  pressure_psi: number;
  true_rul: number;
  predicted_rul: number;
  health_pct: number;
  status: "Healthy" | "Warning" | "Critical";
  anomaly_score: number;
  is_anomaly: boolean;
}

export interface ReplayDataset {
  meta: ReplayMeta;
  cycles: ReplayCycleRow[];
}

export interface ApiPredictResponse {
  cycle: number;
  predicted_rul: number;
  health_pct: number;
  status: "Healthy" | "Warning" | "Critical";
  anomaly_score: number;
  is_anomaly: boolean;
  warming_up: boolean;
}

export interface ApiRawHistoryRow {
  cycle: number;
  [sensor: string]: number;
}

export interface ApiRawHistoryResponse {
  engine_id: number;
  history: ApiRawHistoryRow[];
}

export interface AdaptedSensorReading extends SensorReading {
  predictedRul?: number | undefined;
  trueRul?: number | undefined;
  anomalyScore?: number | undefined;
  isAnomaly?: boolean | undefined;
  warmingUp?: boolean | undefined;
}

export interface RulPoint {
  cycle: number;
  predictedRul: number;
  trueRul: number;
}

export interface SensorBaseline {
  coreTemp: number;
  fanSpeed: number;
  pressure: number;
}

export interface AdaptedEngineState extends EngineState {
  currentReading: AdaptedSensorReading;
  predictedRul?: number | undefined;
  trueRul?: number | undefined;
  anomalyScore?: number | undefined;
  isAnomaly?: boolean | undefined;
  warmingUp?: boolean | undefined;
  totalCycles?: number | undefined;
  rulCap?: number | undefined;
  rulHistory?: RulPoint[] | undefined;
  sensorBaseline?: SensorBaseline | null | undefined;
}

export function adaptStatus(status: string): HealthStatus {
  const normalized = status.trim().toLowerCase();
  if (normalized === "critical") return "critical";
  if (normalized === "warning") return "warning";
  return "healthy";
}

export function adaptReplayCycleToReading(row: ReplayCycleRow): AdaptedSensorReading {
  const warmingUp = row.cycle < 10;
  return {
    cycle: row.cycle,
    elapsedSeconds: row.cycle,
    coreTemp: row.core_temp_c,
    fanSpeed: row.fan_speed_rpm,
    pressure: row.pressure_psi,
    predictedRul: row.predicted_rul,
    trueRul: row.true_rul,
    anomalyScore: row.anomaly_score,
    isAnomaly: warmingUp ? false : row.is_anomaly,
    warmingUp,
  };
}

export function adaptApiPredictionToReading(
  row: ReplayCycleRow,
  pred: ApiPredictResponse,
): AdaptedSensorReading {
  return {
    cycle: pred.cycle,
    elapsedSeconds: pred.cycle,
    coreTemp: row.core_temp_c,
    fanSpeed: row.fan_speed_rpm,
    pressure: row.pressure_psi,
    predictedRul: pred.predicted_rul,
    trueRul: row.true_rul,
    anomalyScore: pred.anomaly_score,
    isAnomaly: pred.warming_up ? false : pred.is_anomaly,
    warmingUp: pred.warming_up,
  };
}

export function computeSensorBaseline(readings: SensorReading[]): SensorBaseline | null {
  const window = readings.filter((item) => item.cycle >= 1).slice(0, 10);
  if (window.length === 0) return null;

  const count = window.length;
  return {
    coreTemp: window.reduce((sum, item) => sum + item.coreTemp, 0) / count,
    fanSpeed: window.reduce((sum, item) => sum + item.fanSpeed, 0) / count,
    pressure: window.reduce((sum, item) => sum + item.pressure, 0) / count,
  };
}
