import { describe, it, expect } from "vitest";
import {
  optionsForContext,
  classifyGesture,
  isHeldLongEnough,
  angleForOption,
  optionOffset,
  optionAtRelease,
  cruiseAgl,
  DEFAULT_CRUISE_AGL,
  HOLD_MS,
  TAP_MOVE_PX,
  MENU_DEADZONE_PX,
} from "@/lib/radialMenu";

describe("optionsForContext", () => {
  it("offers Loiter-here and Focus-POI over empty terrain", () => {
    const ids = optionsForContext("empty").map((o) => o.id);
    expect(ids).toContain("loiter_here");
    expect(ids).toContain("focus_poi");
  });

  it("gives a different option set for an entity than for empty terrain", () => {
    const empty = optionsForContext("empty").map((o) => o.id).sort();
    const entity = optionsForContext("entity").map((o) => o.id).sort();
    expect(entity).not.toEqual(empty);
  });

  it("every option has an id and a human label", () => {
    for (const ctx of ["empty", "entity"] as const) {
      for (const o of optionsForContext(ctx)) {
        expect(o.id).toBeTruthy();
        expect(o.label).toBeTruthy();
      }
    }
  });
});

describe("classifyGesture (tap vs hold)", () => {
  it("a quick release without drag is a tap (Go-to)", () => {
    expect(
      classifyGesture({ x: 100, y: 100, t: 0 }, { x: 101, y: 99, t: HOLD_MS - 50 }),
    ).toBe("tap");
  });

  it("a release after the hold threshold is a hold (menu)", () => {
    expect(
      classifyGesture({ x: 100, y: 100, t: 0 }, { x: 100, y: 100, t: HOLD_MS + 10 }),
    ).toBe("hold");
  });

  it("a quick release that dragged past the move threshold is a hold, not a tap", () => {
    expect(
      classifyGesture({ x: 100, y: 100, t: 0 }, { x: 100 + TAP_MOVE_PX + 5, y: 100, t: 10 }),
    ).toBe("hold");
  });
});

describe("isHeldLongEnough", () => {
  it("is false before the hold threshold and true at/after it", () => {
    expect(isHeldLongEnough(1000, 1000 + HOLD_MS - 1)).toBe(false);
    expect(isHeldLongEnough(1000, 1000 + HOLD_MS)).toBe(true);
  });
});

describe("angle/offset layout", () => {
  it("lays options out as equal clockwise wedges from the top", () => {
    expect(angleForOption(0, 4)).toBeCloseTo(0);
    expect(angleForOption(1, 4)).toBeCloseTo(Math.PI / 2);
    expect(angleForOption(2, 4)).toBeCloseTo(Math.PI);
  });

  it("places the first option above the centre (negative dy)", () => {
    const { dx, dy } = optionOffset(0, 4, 60);
    expect(dx).toBeCloseTo(0);
    expect(dy).toBeCloseTo(-60);
  });
});

describe("optionAtRelease", () => {
  const opts = optionsForContext("empty"); // 3 options: move(top), loiter_here, focus_poi

  it("selects the top option for a release straight up", () => {
    expect(optionAtRelease(opts, 0, -80)?.id).toBe("move");
  });

  it("selects the option in the released direction (release-angle → option)", () => {
    // 3 options at 0, 120, 240 degrees clockwise from top.
    const r = 80;
    const a120 = (2 * Math.PI) / 3;
    const o120 = optionAtRelease(opts, Math.sin(a120) * r, -Math.cos(a120) * r);
    expect(o120?.id).toBe(opts[1].id);
  });

  it("cancels (null) when released inside the deadzone (empty centre)", () => {
    expect(optionAtRelease(opts, 0, -(MENU_DEADZONE_PX - 1))).toBeNull();
  });

  it("cancels (null) when there are no options", () => {
    expect(optionAtRelease([], 0, -100)).toBeNull();
  });
});

describe("cruiseAgl hook (Slice 12 seam)", () => {
  it("falls back to the default when no per-selection cruise altitude is set", () => {
    expect(cruiseAgl()).toBe(DEFAULT_CRUISE_AGL);
    expect(cruiseAgl({})).toBe(DEFAULT_CRUISE_AGL);
  });
  it("uses an explicit selection.cruise_agl when present", () => {
    expect(cruiseAgl({ cruise_agl: 75 })).toBe(75);
  });
});
