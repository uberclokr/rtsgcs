import { describe, it, expect } from "vitest";
import {
  DEFAULT_REGION_HALF_SPAN_DEG,
  buildJoinRequest,
  parseOperationMessage,
  regionAround,
  type GeoFix,
} from "./operation";

describe("operation bootstrap", () => {
  it("builds a join request carrying a geolocation fix", () => {
    const fix: GeoFix = { lat: 40.0, lon: -105.0 };
    expect(buildJoinRequest(fix)).toEqual({ type: "join_operation", lat: 40.0, lon: -105.0 });
  });

  it("builds a null join request when geolocation is denied/unavailable", () => {
    // The backend reads a null fix as 'use the configured default' (ADR-0025 fallback).
    expect(buildJoinRequest(null)).toEqual({ type: "join_operation", lat: null, lon: null });
  });

  it("parses an operation message into a base + source", () => {
    const msg = { type: "operation", base: { lat: 44.6368, lon: -124.0535 }, source: "default" };
    expect(parseOperationMessage(msg)).toEqual({
      base: { lat: 44.6368, lon: -124.0535 },
      source: "default",
    });
  });

  it("ignores non-operation / malformed messages", () => {
    expect(parseOperationMessage({ type: "order_status", sysid: 1 })).toBeNull();
    expect(parseOperationMessage({ type: "operation" })).toBeNull();
    expect(parseOperationMessage({ type: "operation", base: { lat: 1 }, source: "x" })).toBeNull();
  });

  it("derives a minimap region box centered on the base", () => {
    const region = regionAround({ lat: 40.0, lon: -105.0 });
    const h = DEFAULT_REGION_HALF_SPAN_DEG;
    expect(region).toEqual({
      west: -105.0 - h,
      east: -105.0 + h,
      south: 40.0 - h,
      north: 40.0 + h,
    });
  });

  it("regionAround stays centered for an arbitrary base (follows a dynamic base)", () => {
    const region = regionAround({ lat: 51.5, lon: -0.1 });
    expect((region.west + region.east) / 2).toBeCloseTo(-0.1, 9);
    expect((region.south + region.north) / 2).toBeCloseTo(51.5, 9);
  });
});
