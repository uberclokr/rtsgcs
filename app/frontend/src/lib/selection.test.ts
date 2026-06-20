import { describe, it, expect } from "vitest";
import { applySelect, selectableSysids } from "@/lib/selection";
import type { Unit, UnitsState } from "@/lib/units";

function unit(sysid: number, commandable: boolean): Unit {
  return {
    sysid, faction: commandable ? "own" : "other", commandable, is_sim: true,
    lat: 0, lon: 0, msl_m: 0, relative_alt_m: 0, vx_ms: 0, vy_ms: 0,
    heading_deg: 0, time_boot_ms: 0,
  };
}

describe("applySelect", () => {
  it("with no modifier, replaces the selection with the picked units", () => {
    expect(applySelect([1, 2], [3], {})).toEqual([3]);
  });

  it("with shift, adds the picked units to the selection (union, no duplicates)", () => {
    expect(applySelect([1, 2], [2, 3], { shift: true })).toEqual([1, 2, 3]);
  });

  it("with ctrl, toggles each picked unit in/out of the selection", () => {
    expect(applySelect([1, 2], [2], { ctrl: true })).toEqual([1]); // present -> removed
    expect(applySelect([1, 2], [3], { ctrl: true })).toEqual([1, 2, 3]); // absent -> added
  });

  it("with no modifier and an empty pick (click on empty space), clears the selection", () => {
    expect(applySelect([1, 2], [], {})).toEqual([]);
  });

  it("with shift and an empty pick, keeps the current selection", () => {
    expect(applySelect([1, 2], [], { shift: true })).toEqual([1, 2]);
  });
});

describe("selectableSysids", () => {
  it("returns only commandable units (e.g. for select-all)", () => {
    const units: UnitsState = { 1: unit(1, true), 2: unit(2, false), 3: unit(3, true) };
    expect(selectableSysids(units).sort()).toEqual([1, 3]);
  });
});
