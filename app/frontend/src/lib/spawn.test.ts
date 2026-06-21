import { describe, expect, it } from "vitest";
import {
  type BuildQueue,
  type VehicleClass,
  dequeue,
  despawnOrder,
  enqueue,
  queuedCount,
  spawnOrder,
  spawnOrdersForQueue,
} from "./spawn";

describe("build queue", () => {
  it("starts empty", () => {
    expect(queuedCount({}, "copter")).toBe(0);
  });

  it("queues N units of a chosen class", () => {
    let q: BuildQueue = {};
    q = enqueue(q, "copter", 3);
    expect(queuedCount(q, "copter")).toBe(3);
    expect(queuedCount(q, "plane")).toBe(0);
  });

  it("accumulates across multiple enqueues of the same class", () => {
    let q: BuildQueue = enqueue({}, "copter", 2);
    q = enqueue(q, "copter", 1);
    expect(queuedCount(q, "copter")).toBe(3);
  });

  it("tracks distinct classes independently", () => {
    let q: BuildQueue = enqueue({}, "copter", 2);
    q = enqueue(q, "plane", 1);
    expect(queuedCount(q, "copter")).toBe(2);
    expect(queuedCount(q, "plane")).toBe(1);
  });

  it("dequeue removes one and never goes negative", () => {
    let q: BuildQueue = enqueue({}, "copter", 1);
    q = dequeue(q, "copter");
    expect(queuedCount(q, "copter")).toBe(0);
    q = dequeue(q, "copter");
    expect(queuedCount(q, "copter")).toBe(0);
  });
});

describe("spawn-request construction", () => {
  it("builds a ground spawn intent from class + drop point + sampled terrain height", () => {
    const order = spawnOrder("copter", 44.65, -124.05, 77.0);
    expect(order).toEqual({
      type: "spawn",
      vehicle_class: "copter",
      lat: 44.65,
      lon: -124.05,
      terrain_msl_m: 77.0,
      substrate: "mock",
    });
  });

  it("carries the sampled terrain height verbatim (the seed, ADR-0015)", () => {
    expect(spawnOrder("plane", 1, 2, 123.5).terrain_msl_m).toBe(123.5);
  });

  it("defaults to the mock substrate but carries sitl when chosen (ADR-0014)", () => {
    expect(spawnOrder("copter", 1, 2, 3).substrate).toBe("mock");
    expect(spawnOrder("copter", 1, 2, 3, "sitl").substrate).toBe("sitl");
  });

  it("despawn intent carries the target sysids", () => {
    expect(despawnOrder([2, 5])).toEqual({ type: "despawn", sysids: [2, 5] });
  });
});

describe("spawnOrdersForQueue", () => {
  it("emits one spawn per queued unit, preserving class counts", () => {
    const q: BuildQueue = enqueue(enqueue({}, "copter", 2), "plane", 1);
    const orders = spawnOrdersForQueue(q, 44.65, -124.05, 77.0);
    const classes = orders.map((o) => o.vehicle_class).sort();
    expect(orders).toHaveLength(3);
    expect(classes).toEqual(["copter", "copter", "plane"]);
    for (const o of orders) {
      expect(o.lat).toBe(44.65);
      expect(o.lon).toBe(-124.05);
      expect(o.terrain_msl_m).toBe(77.0);
      expect(o.substrate).toBe("mock");
    }
  });

  it("threads the chosen substrate onto every spawn (ADR-0014)", () => {
    const q: BuildQueue = enqueue({}, "copter", 2);
    const orders = spawnOrdersForQueue(q, 0, 0, 0, "sitl");
    expect(orders).toHaveLength(2);
    for (const o of orders) expect(o.substrate).toBe("sitl");
  });

  it("an empty queue yields no spawn orders", () => {
    expect(spawnOrdersForQueue({}, 0, 0, 0)).toEqual([]);
  });
});

// Type-only guard: VehicleClass is the CONTEXT.md vehicle-class vocabulary.
const _classes: VehicleClass[] = ["copter", "plane", "quadplane", "rover"];
void _classes;
