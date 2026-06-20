import { describe, it, expect } from "vitest";
import { unitsReducer, type UnitsState, type WsMessage } from "@/lib/units";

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
});
