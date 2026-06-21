import { describe, it, expect } from "vitest";
import {
  assignGroup,
  recallGroup,
  isDoubleTap,
  DOUBLE_TAP_MS,
  type ControlGroups,
} from "@/lib/controlGroups";

describe("control groups (Slice 4)", () => {
  it("assignGroup stores the current selection under a slot", () => {
    const g = assignGroup({}, 1, [3, 5, 7]);
    expect(g[1]).toEqual([3, 5, 7]);
  });

  it("assignGroup replaces an existing group and copies the array (no aliasing)", () => {
    const sel = [2, 4];
    const g = assignGroup({ 1: [9] }, 1, sel);
    expect(g[1]).toEqual([2, 4]);
    sel.push(6); // mutating the source must not leak into the stored group
    expect(g[1]).toEqual([2, 4]);
  });

  it("assignGroup leaves other slots untouched", () => {
    const g = assignGroup({ 2: [8] }, 1, [1]);
    expect(g[2]).toEqual([8]);
  });

  it("recallGroup returns the stored members, or empty for an unset slot", () => {
    const g: ControlGroups = { 3: [1, 2] };
    expect(recallGroup(g, 3)).toEqual([1, 2]);
    expect(recallGroup(g, 4)).toEqual([]);
  });
});

describe("isDoubleTap", () => {
  it("is true for the same group recalled again within the window", () => {
    expect(isDoubleTap({ group: 1, t: 1000 }, 1, 1000 + DOUBLE_TAP_MS - 1)).toBe(true);
  });
  it("is false for a different group", () => {
    expect(isDoubleTap({ group: 1, t: 1000 }, 2, 1100)).toBe(false);
  });
  it("is false once the window has elapsed", () => {
    expect(isDoubleTap({ group: 1, t: 1000 }, 1, 1000 + DOUBLE_TAP_MS + 1)).toBe(false);
  });
  it("is false with no prior tap", () => {
    expect(isDoubleTap(null, 1, 1000)).toBe(false);
  });
});
