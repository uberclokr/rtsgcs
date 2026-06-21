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
  rel_alt_m: number; // 0 for a ground (tap) drop; the chosen AGL for an in-flight (hold) drop (Slice 9)
  armed: boolean; // ground drops are disarmed; in-flight drops arrive armed and holding (ADR-0016)
}

// Hold-drag in-flight spawn (Slice 9, ADR-0016): in spawn-placement mode a quick tap drops a unit on
// the ground; pressing and dragging upward past HOLD_THRESHOLD_PX raises an altitude selector whose
// AGL is the drag distance scaled by PX_PER_METER, clamped to DRONE_MAX_HEIGHT.
export const DEFAULT_DRONE_MAX_HEIGHT = 120; // m AGL — the in-flight spawn ceiling (ADR-0016)
export const HOLD_THRESHOLD_PX = 6; // below this the press is a tap (ground drop), not a hold
const PX_PER_METER = 2.5; // upward drag pixels per metre of AGL on the selector

/** True once an upward drag has moved far enough to count as a hold (raising the altitude selector). */
export function isHold(dragUpPx: number): boolean {
  return dragUpPx >= HOLD_THRESHOLD_PX;
}

/** Map an upward drag (pixels) to a chosen AGL in metres, clamped to [0, droneMaxHeight]. */
export function dragToAgl(dragUpPx: number, droneMaxHeight = DEFAULT_DRONE_MAX_HEIGHT): number {
  const agl = dragUpPx / PX_PER_METER;
  return Math.max(0, Math.min(droneMaxHeight, agl));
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
 * A single spawn intent: class + drop point + the Cesium-sampled terrain height, plus which sim
 * substrate to run it on (mock default; sitl boots a real ArduPilot container, ADR-0014). A non-zero
 * relAltM makes it an in-flight (armed, holding) drop (Slice 9); 0 (the default tap) stays
 * grounded/disarmed.
 */
export function spawnOrder(
  cls: VehicleClass,
  lat: number,
  lon: number,
  terrainMslM: number,
  substrate: Substrate = "mock",
  relAltM = 0,
): SpawnOrder {
  const armed = relAltM > 0; // in-flight drops arrive armed and holding; a ground drop is disarmed
  return {
    type: "spawn",
    vehicle_class: cls,
    lat,
    lon,
    terrain_msl_m: terrainMslM,
    substrate,
    rel_alt_m: armed ? relAltM : 0,
    armed,
  };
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
  relAltM = 0,
): SpawnOrder[] {
  const orders: SpawnOrder[] = [];
  for (const [cls, n] of Object.entries(queue) as [VehicleClass, number][]) {
    for (let i = 0; i < n; i++) orders.push(spawnOrder(cls, lat, lon, terrainMslM, substrate, relAltM));
  }
  return orders;
}
