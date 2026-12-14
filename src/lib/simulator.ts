import type { EngineId, EngineState, HealthStatus, SensorReading } from "@/types";

export const ENGINE_LIFESPAN = 200;
const SENSOR_WINDOW = 60;

export function getHealthStatus(health: number): HealthStatus {
  if (health >= 60) return "healthy";
  if (health >= 30) return "warning";
  return "critical";
}

export function createInitialEngineState(engineId: EngineId): EngineState {
  return {
    engineId,
    cycle: 0,
    health: 100,
    rul: ENGINE_LIFESPAN,
    status: "healthy",
    currentReading: {
      cycle: 0,
      elapsedSeconds: 0,
      coreTemp: 520,
      fanSpeed: 2400,
      pressure: 44,
    },
    sensorHistory: [],
    healthHistory: [],
    events: [],
    running: false,
    failed: false,
    alertDismissed: false,
    faultDamage: 0,
    randomState: seedForEngine(engineId),
  };
}

export function advanceEngine(state: EngineState): EngineState {
  if (state.failed) return state;

  const cycle = Math.min(state.cycle + 1, ENGINE_LIFESPAN);
  const healthNoise = gaussian(state.randomState);
  const baseHealth = 100 * (1 - (cycle / ENGINE_LIFESPAN) ** 2.2);
  const health = cycle >= ENGINE_LIFESPAN
    ? 0
    : clamp(baseHealth - state.faultDamage + healthNoise.value * 0.42, 0, 100);
  const sensor = makeSensorReading(cycle, health, healthNoise.state);
  const failed = cycle >= ENGINE_LIFESPAN;
  const sensorHistory = [...state.sensorHistory, sensor.reading].slice(-SENSOR_WINDOW);

  return {
    ...state,
    cycle,
    health,
    rul: Math.max(0, ENGINE_LIFESPAN - cycle),
    status: getHealthStatus(health),
    currentReading: sensor.reading,
    sensorHistory,
    healthHistory: [...state.healthHistory, { cycle, health }],
    running: failed ? false : state.running,
    failed,
    alertDismissed: health >= 30 ? false : state.health < 30 ? state.alertDismissed : false,
    randomState: sensor.state,
  };
}

export function applyFault(state: EngineState): EngineState {
  if (state.failed) return state;

  const faultDamage = Math.min(72, state.faultDamage + 18);
  const healthNoise = gaussian(state.randomState);
  const baseHealth = 100 * (1 - (state.cycle / ENGINE_LIFESPAN) ** 2.2);
  const health = clamp(baseHealth - faultDamage + healthNoise.value * 0.42, 0, 100);
  const sensor = makeSensorReading(state.cycle, health, healthNoise.state);

  return {
    ...state,
    health,
    status: getHealthStatus(health),
    currentReading: sensor.reading,
    sensorHistory: [...state.sensorHistory, sensor.reading].slice(-SENSOR_WINDOW),
    healthHistory: [...state.healthHistory, { cycle: state.cycle, health }],
    faultDamage,
    alertDismissed: health >= 30 ? false : state.health < 30 ? state.alertDismissed : false,
    randomState: sensor.state,
  };
}

function makeSensorReading(cycle: number, health: number, seed: number) {
  const wear = 1 - health / 100;
  const temperatureNoise = gaussian(seed);
  const fanNoise = gaussian(temperatureNoise.state);
  const pressureNoise = gaussian(fanNoise.state);
  const reading: SensorReading = {
    cycle,
    elapsedSeconds: cycle,
    coreTemp: round(520 + 120 * wear + temperatureNoise.value * (1.7 + wear * 1.1), 1),
    fanSpeed: Math.round(2400 + fanNoise.value * (5 + wear * 43)),
    pressure: round(44 - 8 * wear + pressureNoise.value * (0.13 + wear * 0.18), 1),
  };

  return { reading, state: pressureNoise.state };
}

function seedForEngine(engineId: EngineId): number {
  return (0x9e3779b9 ^ Math.imul(engineId, 0x85ebca6b)) >>> 0 || 1;
}

function nextRandom(seed: number) {
  let value = seed | 0;
  value ^= value << 13;
  value ^= value >>> 17;
  value ^= value << 5;
  const state = value >>> 0 || 1;
  return { value: (state + 1) / 4294967297, state };
}

function gaussian(seed: number) {
  const first = nextRandom(seed);
  const second = nextRandom(first.state);
  const value = Math.sqrt(-2 * Math.log(first.value)) * Math.cos(2 * Math.PI * second.value);
  return { value, state: second.state };
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function round(value: number, digits: number) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}