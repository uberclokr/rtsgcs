import { describe, it, expect } from "vitest";
import { computeAgl } from "@/lib/agl";

describe("computeAgl", () => {
  it("is MSL altitude minus the terrain height beneath the unit", () => {
    expect(computeAgl(150, 100)).toBe(50);
  });

  it("goes negative when a unit is below the terrain surface (sim crash signal)", () => {
    // Used by terrain-crash detection (ADR-0005); must not be clamped to zero.
    expect(computeAgl(95, 100)).toBe(-5);
  });
});
