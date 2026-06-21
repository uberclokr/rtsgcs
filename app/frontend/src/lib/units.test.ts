import { describe, it, expect } from "vitest";
import { unitsReducer, pruneStale, type UnitsState, type WsMessage } from "@/lib/units";

function telemetry(sysid: number, lat: number): WsMessage {
  return {
    type: "unit_telemetry",
    unit: {
      sysid,
      faction: "own",
      commandable: true,
      is_sim: true,
      lat,
      lon: 0,
      msl_m: 0,
      relative_alt_m: 0,
      vx_ms: 0,
      vy_ms: 0,
      heading_deg: 0,
      time_boot_ms: 0,
    },
  };
}

describe("unitsReducer", () => {
  it("adds a unit on first telemetry, keyed by sysid", () => {
    const state = unitsReducer({}, telemetry(1, 44.6));
    expect(state[1].lat).toBe(44.6);
  });

  it("updates the same unit in place on subsequent telemetry", () => {
    let state: UnitsState = {};
    state = unitsReducer(state, telemetry(1, 44.6));
    state = unitsReducer(state, telemetry(1, 45.0));
    expect(Object.keys(state)).toHaveLength(1);
    expect(state[1].lat).toBe(45.0);
  });

  it("ignores non-telemetry messages", () => {
    const state: UnitsState = { 1: telemetry(1, 1).unit };
    expect(unitsReducer(state, { type: "ack" } as WsMessage)).toBe(state);
  });

  it("stamps lastSeen when a wall-clock time is supplied", () => {
    const state = unitsReducer({}, telemetry(1, 1), 1234);
    expect(state[1].lastSeen).toBe(1234);
  });
});

describe("pruneStale", () => {
  it("drops units not seen within the TTL", () => {
    const state: UnitsState = {
      1: { ...telemetry(1, 1).unit, lastSeen: 1000 },
      2: { ...telemetry(2, 1).unit, lastSeen: 5000 },
    };
    // now=6000, ttl=2000 -> cutoff 4000; unit 1 (1000) stale, unit 2 (5000) kept
    expect(Object.keys(pruneStale(state, 6000, 2000))).toEqual(["2"]);
  });

  it("returns the same reference when nothing is stale (no needless re-render)", () => {
    const state: UnitsState = { 1: { ...telemetry(1, 1).unit, lastSeen: 5000 } };
    expect(pruneStale(state, 6000, 2000)).toBe(state);
  });
});
