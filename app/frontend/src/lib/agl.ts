// GCS-side AGL (ADR-0002): the ground station holds the Cesium terrain model the unit lacks, so it
// computes a unit's height above ground as its MSL altitude minus the terrain height beneath it.
// Not clamped — a negative value means the unit is below the surface (sim terrain-crash signal).
export function computeAgl(mslMeters: number, terrainHeightMeters: number): number {
  return mslMeters - terrainHeightMeters;
}
