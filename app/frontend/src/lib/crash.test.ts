import { describe, it, expect } from "vitest";
import { detectCrashes, stepCrash, TAKEOFF_CLEAR_M, CRASH_MARGIN_M } from "@/lib/crash";

describe("stepCrash (per-unit, ADR-0005)", () => {
  it("does not fire before the unit has cleared the surface on takeoff", () => {
    // Sitting on the ground (AGL ~0) is below -CRASH_MARGIN? no — but even a dip must not count
    // until the unit has first climbed clear, so a grounded unit never trips it.
    const r = stepCrash(undefined, 0, true);
    expect(r.crashed).toBe(false);
    expect(r.track?.cleared).toBe(false);
  });

  it("marks cleared once AGL climbs past the takeoff-clear height", () => {
    const r = stepCrash(undefined, TAKEOFF_CLEAR_M, true);
    expect(r.track?.cleared).toBe(true);
    expect(r.crashed).toBe(false);
  });

  it("fires once a cleared unit sinks below terrain past the crash margin", () => {
    const cleared = stepCrash(undefined, 30, true).track;
    const r = stepCrash(cleared, -(CRASH_MARGIN_M + 0.1), true);
    expect(r.crashed).toBe(true);
    expect(r.track?.crashed).toBe(true);
  });

  it("is one-shot — does not re-fire while it stays below terrain", () => {
    const cleared = stepCrash(undefined, 30, true).track;
    const first = stepCrash(cleared, -10, true);
    expect(first.crashed).toBe(true);
    const second = stepCrash(first.track, -12, true);
    expect(second.crashed).toBe(false);
  });

  it("a small dip within the crash margin is not a crash", () => {
    const cleared = stepCrash(undefined, 30, true).track;
    const r = stepCrash(cleared, -(CRASH_MARGIN_M - 0.5), true);
    expect(r.crashed).toBe(false);
  });

  it("NEVER tracks or fires for a real (non-sim) unit — load-bearing safety guard", () => {
    // Even a real unit reported well below terrain (GCS-vs-onboard model mismatch) is left alone.
    const r = stepCrash({ cleared: true, crashed: false }, -100, false);
    expect(r.crashed).toBe(false);
    expect(r.track).toBeUndefined();
  });
});

describe("detectCrashes (state reducer over all units)", () => {
  const samples = (xs: Array<[number, number, boolean]>) =>
    xs.map(([sysid, agl, isSim]) => ({ sysid, agl, isSim }));

  it("returns the sysids that crashed this step and advances state", () => {
    const climbed = detectCrashes({}, samples([[1, 30, true], [2, 30, true]])).state;
    const { state, crashed } = detectCrashes(
      climbed,
      samples([[1, -10, true], [2, 25, true]]),
    );
    expect(crashed).toEqual([1]);
    expect(state[1].crashed).toBe(true);
    expect(state[2].crashed).toBe(false);
  });

  it("ignores real units entirely", () => {
    const { crashed, state } = detectCrashes({}, samples([[9, -50, false]]));
    expect(crashed).toEqual([]);
    expect(state[9]).toBeUndefined();
  });
});
