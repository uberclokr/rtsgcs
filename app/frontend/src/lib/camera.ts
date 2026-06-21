// RTS camera helpers (Slice 6), pure. The Cesium-specific motion lives in CesiumViewer; these are
// the testable bits: where a selection's centre is, and which way the held keys say to pan.

export interface LonLat {
  lon: number;
  lat: number;
}

/** Mean lon/lat of the given points (the follow-camera target), or null if there are none. */
export function centroidLonLat(points: LonLat[]): LonLat | null {
  if (points.length === 0) return null;
  let lon = 0;
  let lat = 0;
  for (const p of points) {
    lon += p.lon;
    lat += p.lat;
  }
  return { lon: lon / points.length, lat: lat / points.length };
}

const RIGHT_KEYS = new Set(["d", "arrowright"]);
const LEFT_KEYS = new Set(["a", "arrowleft"]);
const FORWARD_KEYS = new Set(["w", "arrowup"]);
const BACK_KEYS = new Set(["s", "arrowdown"]);

/** Screen-space pan direction from the currently-held keys: +x = right, +y = forward (up-screen). */
export function panKeyVector(keys: Set<string>): { x: number; y: number } {
  const has = (s: Set<string>) => [...s].some((k) => keys.has(k));
  return {
    x: (has(RIGHT_KEYS) ? 1 : 0) - (has(LEFT_KEYS) ? 1 : 0),
    y: (has(FORWARD_KEYS) ? 1 : 0) - (has(BACK_KEYS) ? 1 : 0),
  };
}

/** Keys that drive camera panning (so the keyboard handler can tell pan keys from command keys). */
export const PAN_KEYS = new Set([
  ...RIGHT_KEYS,
  ...LEFT_KEYS,
  ...FORWARD_KEYS,
  ...BACK_KEYS,
]);
