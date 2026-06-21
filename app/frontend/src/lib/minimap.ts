// Minimap projection (Slice 6), pure. Maps a geographic region to normalized minimap coordinates
// (x: 0 west → 1 east, y: 0 north → 1 south, matching screen top-down) and back, so the minimap can
// place unit dots and turn a click into a lon/lat for the main camera to fly to.

export interface Bounds {
  west: number;
  east: number;
  south: number;
  north: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** lon/lat → normalized minimap (x,y) in [0,1], clamped to the region. */
export function project(lon: number, lat: number, b: Bounds): { x: number; y: number } {
  return {
    x: clamp01((lon - b.west) / (b.east - b.west)),
    y: clamp01((b.north - lat) / (b.north - b.south)),
  };
}

/** Normalized minimap (x,y) → lon/lat. */
export function unproject(x: number, y: number, b: Bounds): { lon: number; lat: number } {
  return {
    lon: b.west + x * (b.east - b.west),
    lat: b.north - y * (b.north - b.south),
  };
}
