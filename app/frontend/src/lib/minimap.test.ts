import { describe, it, expect } from "vitest";
import { project, unproject, type Bounds } from "@/lib/minimap";

// A simple square region for the math: 2° wide/tall.
const B: Bounds = { west: -125, east: -123, south: 44, north: 46 };

describe("minimap project", () => {
  it("puts the NW corner at (0,0) and SE corner at (1,1)", () => {
    expect(project(-125, 46, B)).toEqual({ x: 0, y: 0 });
    expect(project(-123, 44, B)).toEqual({ x: 1, y: 1 });
  });
  it("puts the centre at (0.5, 0.5)", () => {
    expect(project(-124, 45, B)).toEqual({ x: 0.5, y: 0.5 });
  });
  it("clamps points outside the bounds to the edge", () => {
    expect(project(-130, 50, B)).toEqual({ x: 0, y: 0 });
    expect(project(-120, 40, B)).toEqual({ x: 1, y: 1 });
  });
});

describe("minimap unproject", () => {
  it("is the inverse of project for interior points", () => {
    const p = project(-124.3, 45.2, B);
    const ll = unproject(p.x, p.y, B);
    expect(ll.lon).toBeCloseTo(-124.3, 9);
    expect(ll.lat).toBeCloseTo(45.2, 9);
  });
  it("maps screen-top (y=0) to the north edge", () => {
    expect(unproject(0.5, 0, B)).toEqual({ lon: -124, lat: 46 });
  });
});
