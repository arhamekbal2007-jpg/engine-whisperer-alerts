import { describe, expect, it } from "vitest";

import { advanceEngine, applyFault, createInitialEngineState, getHealthStatus } from "@/lib/simulator";

describe("turbofan simulator", () => {
  it("uses the requested health thresholds, including boundary values", () => {
    expect(getHealthStatus(60)).toBe("healthy");
    expect(getHealthStatus(59.9)).toBe("warning");
    expect(getHealthStatus(30)).toBe("warning");
    expect(getHealthStatus(29.9)).toBe("critical");
  });

  it("repeats seeded readings for an engine while keeping engines independent", () => {
    const firstEngine = advanceEngine(createInitialEngineState(1));
    const sameEngineAgain = advanceEngine(createInitialEngineState(1));
    const otherEngine = advanceEngine(createInitialEngineState(2));

    expect(firstEngine.currentReading).toEqual(sameEngineAgain.currentReading);
    expect(firstEngine.currentReading).not.toEqual(otherEngine.currentReading);
    expect(createInitialEngineState(1).cycle).toBe(0);
  });

  it("reduces health abruptly when a fault is injected", () => {
    const initial = createInitialEngineState(3);
    const faulted = applyFault(initial);

    expect(faulted.health).toBeLessThan(initial.health - 15);
    expect(faulted.faultDamage).toBeGreaterThan(0);
  });

  it("stops at cycle 200 with zero remaining useful life", () => {
    const nearFailure = {
      ...createInitialEngineState(4),
      cycle: 199,
      rul: 1,
      health: 1,
      status: "critical" as const,
      running: true,
    };
    const failed = advanceEngine(nearFailure);

    expect(failed.cycle).toBe(200);
    expect(failed.rul).toBe(0);
    expect(failed.health).toBe(0);
    expect(failed.failed).toBe(true);
    expect(failed.running).toBe(false);
  });
});