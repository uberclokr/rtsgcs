import { describe, it, expect } from "vitest";
import { centroidLonLat, panKeyVector } from "@/lib/camera";

describe("centroidLonLat", () => {
  it("averages the lon/lat of the given points", () => {
    const c = centroidLonLat([{ lon: -124, lat: 44 }, { lon: -124.02, lat: 44.02 }])!;
    expect(c.lon).toBeCloseTo(-124.01, 9);
    expect(c.lat).toBeCloseTo(44.01, 9);
  });
  it("returns null for an empty set", () => {
    expect(centroidLonLat([])).toBeNull();
  });
});

describe("panKeyVector", () => {
  it("maps D/right to +x and A/left to -x", () => {
    expect(panKeyVector(new Set(["d"]))).toEqual({ x: 1, y: 0 });
    expect(panKeyVector(new Set(["a"]))).toEqual({ x: -1, y: 0 });
    expect(panKeyVector(new Set(["arrowright"]))).toEqual({ x: 1, y: 0 });
  });
  it("maps W/up to +y (forward) and S/down to -y", () => {
    expect(panKeyVector(new Set(["w"]))).toEqual({ x: 0, y: 1 });
    expect(panKeyVector(new Set(["s"]))).toEqual({ x: 0, y: -1 });
    expect(panKeyVector(new Set(["arrowdown"]))).toEqual({ x: 0, y: -1 });
  });
  it("combines opposing keys to zero and diagonals to both axes", () => {
    expect(panKeyVector(new Set(["a", "d"]))).toEqual({ x: 0, y: 0 });
    expect(panKeyVector(new Set(["w", "d"]))).toEqual({ x: 1, y: 1 });
  });
  it("is zero with no pan keys held", () => {
    expect(panKeyVector(new Set(["h", "1"]))).toEqual({ x: 0, y: 0 });
  });
});
