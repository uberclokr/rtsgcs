import { describe, it, expect } from "vitest";
import { actionVisualFor, type GeoPoint } from "@/lib/actionVisuals";
import type { OrderStatus } from "@/lib/orders";

const pos: GeoPoint = { lat: 44.6, lon: -124.0, alt: 30 };

function status(order: string | null, chain: OrderStatus["chain"] = [], lifecycle = "airborne"): OrderStatus {
  return { lifecycle, order, chain };
}

describe("actionVisualFor — chains (PRD story 14)", () => {
  it("draws a path of [pos, wp1, wp2, ...] in order through the remaining chain", () => {
    const chain = [
      { lat: 44.61, lon: -124.0, alt: 30 },
      { lat: 44.62, lon: -123.99, alt: 40 },
      { lat: 44.63, lon: -123.98, alt: 50 },
    ];
    const v = actionVisualFor(pos, status("chain", chain))!;
    expect(v.path).toEqual([pos, ...chain]);
  });

  it("marks the final remaining waypoint as the destination", () => {
    const chain = [
      { lat: 44.61, lon: -124.0, alt: 30 },
      { lat: 44.62, lon: -123.99, alt: 40 },
    ];
    const v = actionVisualFor(pos, status("chain", chain))!;
    expect(v.destination).toEqual(chain[chain.length - 1]);
  });

  it("clears once the chain has drained to empty (order complete)", () => {
    expect(actionVisualFor(pos, status("chain", []))).toBeNull();
  });
});

describe("actionVisualFor — single Move", () => {
  it("yields one destination marker at the remembered move target", () => {
    const target = { lat: 44.7, lon: -124.1, alt: 60 };
    const v = actionVisualFor(pos, status("move", []), target)!;
    expect(v.destination).toEqual(target);
    expect(v.path).toEqual([pos, target]);
  });

  it("the path is a single segment (pos → target) for a Move", () => {
    const target = { lat: 44.7, lon: -124.1, alt: 60 };
    const v = actionVisualFor(pos, status("move", []), target)!;
    expect(v.path).toHaveLength(2);
  });

  it("clears when a Move has no remembered target (nothing to point at)", () => {
    expect(actionVisualFor(pos, status("move", []), null)).toBeNull();
  });
});

describe("actionVisualFor — clears when there is nothing to show", () => {
  it("returns null for a unit with no order status", () => {
    expect(actionVisualFor(pos, undefined)).toBeNull();
  });

  it("returns null once the order is overridden by a non-positional verb (loiter/rtl/land)", () => {
    expect(actionVisualFor(pos, status("loiter"))).toBeNull();
    expect(actionVisualFor(pos, status("rtl"))).toBeNull();
    expect(actionVisualFor(pos, status("land"))).toBeNull();
  });

  it("returns null for an idle airborne unit (order cleared on completion)", () => {
    expect(actionVisualFor(pos, status(null))).toBeNull();
  });

  it("ignores a stale move target once the order is no longer a move", () => {
    const target = { lat: 44.7, lon: -124.1, alt: 60 };
    // order has moved on to loiter; the leftover target must not resurrect a marker
    expect(actionVisualFor(pos, status("loiter"), target)).toBeNull();
  });
});
