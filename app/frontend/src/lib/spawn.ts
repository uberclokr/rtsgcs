// Build-and-drop spawn (ADR-0016): queue units of a vehicle class, then click the globe to drop
// them. Pure logic — queue bookkeeping and spawn/despawn intent construction. No Cesium. The drop
// point's terrain height is sampled from Cesium by the caller and threaded through here as the seed
// (ADR-0015): the GCS is the sole terrain authority, so the unit's ground MSL comes from this sample.

export type VehicleClass = "copter" | "plane" | "quadplane" | "rover";

/** Which sim tier to drop onto: the rich mock (default) or ArduPilot SITL (ADR-0014). */
export type Substrate = "mock" | "sitl";

/** Counts of units queued to build, keyed by vehicle class. */
export type BuildQueue = Partial<Record<VehicleClass, number>>;

export interface SpawnOrder {
  type: "spawn";
  vehicle_class: VehicleClass;
  lat: number;
  lon: number;
  terrain_msl_m: number;
  substrate: Substrate;
}

export function queuedCount(queue: BuildQueue, cls: VehicleClass): number {
  return queue[cls] ?? 0;
}

export function enqueue(queue: BuildQueue, cls: VehicleClass, n = 1): BuildQueue {
  return { ...queue, [cls]: queuedCount(queue, cls) + n };
}

export function dequeue(queue: BuildQueue, cls: VehicleClass): BuildQueue {
  return { ...queue, [cls]: Math.max(0, queuedCount(queue, cls) - 1) };
}

/**
 * A single ground-drop spawn intent: class + drop point + the Cesium-sampled terrain height, plus
 * which sim substrate to run it on (mock default; sitl boots a real ArduPilot container, ADR-0014).
 */
export function spawnOrder(
  cls: VehicleClass,
  lat: number,
  lon: number,
  terrainMslM: number,
  substrate: Substrate = "mock",
): SpawnOrder {
  return { type: "spawn", vehicle_class: cls, lat, lon, terrain_msl_m: terrainMslM, substrate };
}

/** Despawn one unit or a batch, freeing their slots (ADR-0016). */
export function despawnOrder(sysids: number[]) {
  return { type: "despawn", sysids };
}

/** Expand a whole build queue into one spawn intent per queued unit, all dropped at the click. */
export function spawnOrdersForQueue(
  queue: BuildQueue,
  lat: number,
  lon: number,
  terrainMslM: number,
  substrate: Substrate = "mock",
): SpawnOrder[] {
  const orders: SpawnOrder[] = [];
  for (const [cls, n] of Object.entries(queue) as [VehicleClass, number][]) {
    for (let i = 0; i < n; i++) orders.push(spawnOrder(cls, lat, lon, terrainMslM, substrate));
  }
  return orders;
}
