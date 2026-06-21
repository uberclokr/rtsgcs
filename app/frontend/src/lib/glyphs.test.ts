import { describe, expect, it } from "vitest";
import { glyphShape, glyphHeadingPitchRoll, type GlyphAttitude } from "@/lib/glyphs";

describe("glyphShape", () => {
  it("renders a copter as an X-frame", () => {
    expect(glyphShape("copter")).toBe("x-frame");
  });

  it("renders fixed-wing classes as a dart", () => {
    expect(glyphShape("plane")).toBe("dart");
    expect(glyphShape("quadplane")).toBe("dart");
  });

  it("falls back to the X-frame for an unknown class", () => {
    expect(glyphShape("rover")).toBe("x-frame");
    expect(glyphShape(undefined)).toBe("x-frame");
  });
});

describe("glyphHeadingPitchRoll", () => {
  it("orients from the unit's attitude (yaw->heading, pitch, roll)", () => {
    const att: GlyphAttitude = { roll_rad: 0.3, pitch_rad: -0.1, yaw_rad: 1.2 };
    const hpr = glyphHeadingPitchRoll(att);
    expect(hpr.heading).toBeCloseTo(1.2);
    expect(hpr.pitch).toBeCloseTo(-0.1);
    expect(hpr.roll).toBeCloseTo(0.3);
  });

  it("falls back to heading_deg (level) when attitude is absent", () => {
    // No roll/pitch/yaw yet: a unit that only sent GLOBAL_POSITION_INT should still face its
    // compass heading, level (no bank/pitch). 90 deg compass = pi/2 heading.
    const hpr = glyphHeadingPitchRoll({ heading_deg: 90 });
    expect(hpr.heading).toBeCloseTo(Math.PI / 2);
    expect(hpr.pitch).toBe(0);
    expect(hpr.roll).toBe(0);
  });

  it("is level facing north when nothing is known", () => {
    const hpr = glyphHeadingPitchRoll({});
    expect(hpr).toEqual({ heading: 0, pitch: 0, roll: 0 });
  });
});
