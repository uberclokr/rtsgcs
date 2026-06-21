import { describe, it, expect } from "vitest";
import {
  orderStatusReducer,
  launchOrder,
  moveOrder,
  disarmOrder,
  verbOrder,
  needsLaunch,
  type OrderStatusState,
} from "@/lib/orders";

describe("orderStatusReducer", () => {
  it("records a unit's lifecycle/order from an order_status message", () => {
    const s = orderStatusReducer({}, {
      type: "order_status", sysid: 1, lifecycle: "launching", order: "launch",
    });
    expect(s[1]).toEqual({ lifecycle: "launching", order: "launch" });
  });

  it("ignores unrelated messages", () => {
    const s: OrderStatusState = { 1: { lifecycle: "airborne", order: null } };
    expect(orderStatusReducer(s, { type: "unit_telemetry" })).toBe(s);
  });
});

describe("intent builders", () => {
  it("launchOrder targets sysids with a takeoff altitude", () => {
    expect(launchOrder([1, 2], 30)).toEqual({
      type: "order", order: "launch", sysids: [1, 2], params: { alt: 30 },
    });
  });
  it("moveOrder carries the destination", () => {
    expect(moveOrder([1], 44.6, -124.0, 30)).toEqual({
      type: "order", order: "move", sysids: [1], params: { lat: 44.6, lon: -124.0, alt: 30 },
    });
  });
  it("disarmOrder targets sysids with no params (safety verb)", () => {
    expect(disarmOrder([3, 4])).toEqual({ type: "order", order: "disarm", sysids: [3, 4] });
  });
  it("verbOrder builds a param-less order for each verb", () => {
    expect(verbOrder("rtl", [1, 2])).toEqual({ type: "order", order: "rtl", sysids: [1, 2] });
    expect(verbOrder("land", [5])).toEqual({ type: "order", order: "land", sysids: [5] });
  });
});

describe("needsLaunch", () => {
  it("returns selected units that are not airborne (grounded or unknown)", () => {
    const status: OrderStatusState = {
      1: { lifecycle: "airborne", order: null },
      2: { lifecycle: "grounded", order: null },
    };
    // 3 has no status yet -> treat as needing launch
    expect(needsLaunch([1, 2, 3], status).sort()).toEqual([2, 3]);
  });
});
