import { describe, it, expect } from "vitest";
import {
  DEFAULT_CRUISE_AGL,
  clampCruiseAgl,
  selectionCruiseAgl,
  applyCruiseAgl,
  type CruiseAglState,
} from "./cruiseAltitude";

describe("clampCruiseAgl", () => {
  it("clamps to [0, droneMaxHeight]", () => {
    expect(clampCruiseAgl(50, 120)).toBe(50);
    expect(clampCruiseAgl(-10, 120)).toBe(0);
    expect(clampCruiseAgl(200, 120)).toBe(120);
    expect(clampCruiseAgl(120, 120)).toBe(120);
  });
});

describe("selectionCruiseAgl", () => {
  it("returns the default when nothing is set", () => {
    expect(selectionCruiseAgl({}, [1, 2])).toBe(DEFAULT_CRUISE_AGL);
  });
  it("returns the default for an empty selection", () => {
    const state: CruiseAglState = { 1: 80 };
    expect(selectionCruiseAgl(state, [])).toBe(DEFAULT_CRUISE_AGL);
  });
  it("returns a unit's stored cruise AGL", () => {
    const state: CruiseAglState = { 1: 80 };
    expect(selectionCruiseAgl(state, [1])).toBe(80);
  });
  it("returns the shared value when all selected units agree", () => {
    const state: CruiseAglState = { 1: 60, 2: 60 };
    expect(selectionCruiseAgl(state, [1, 2])).toBe(60);
  });
  it("falls back to the default when selected units disagree (mixed)", () => {
    const state: CruiseAglState = { 1: 60, 2: 90 };
    expect(selectionCruiseAgl(state, [1, 2])).toBe(DEFAULT_CRUISE_AGL);
  });
  it("treats an unset unit as the default when comparing", () => {
    const state: CruiseAglState = { 1: 60 };
    // unit 2 has no stored value -> default 30, disagrees with 60 -> default
    expect(selectionCruiseAgl(state, [1, 2])).toBe(DEFAULT_CRUISE_AGL);
  });
});

describe("applyCruiseAgl", () => {
  it("sets a clamped value for every selected unit", () => {
    const next = applyCruiseAgl({}, [1, 2, 3], 75, 120);
    expect(next).toEqual({ 1: 75, 2: 75, 3: 75 });
  });
  it("clamps the applied value to droneMaxHeight", () => {
    const next = applyCruiseAgl({}, [1], 999, 120);
    expect(next[1]).toBe(120);
  });
  it("does not mutate the prior state and preserves other units", () => {
    const prev: CruiseAglState = { 9: 40 };
    const next = applyCruiseAgl(prev, [1], 50, 120);
    expect(next).toEqual({ 9: 40, 1: 50 });
    expect(prev).toEqual({ 9: 40 });
  });
  it("persists across re-selection: a value set once is read back later", () => {
    const set = applyCruiseAgl({}, [1, 2], 90, 120);
    // de-select then re-select unit 1 — its value is still there
    expect(selectionCruiseAgl(set, [1])).toBe(90);
  });
  it("ignores an empty selection", () => {
    const prev: CruiseAglState = { 1: 40 };
    expect(applyCruiseAgl(prev, [], 80, 120)).toEqual(prev);
  });
});
