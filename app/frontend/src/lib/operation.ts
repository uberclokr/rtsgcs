// Operation base bootstrap — frontend side (Slice 21b, ADR-0025). On connect the browser offers its
// geolocation; the backend establishes (or holds) the operation base and replies with it. This is the
// pure logic the WS hook and the page share: build the join request from a geolocation result, parse
// the operation reply, and derive the minimap region box from the (now dynamic) base. No React, no DOM.
import type { Bounds } from "@/lib/minimap";

/** A browser geolocation fix, or null when permission was denied / it's unavailable (headless/CI). */
export type GeoFix = { lat: number; lon: number } | null;

/** Where the active base came from — surfaced in the HUD so the operator can see how it was decided. */
export type BaseSource = "geolocation" | "default" | "override";

export interface OperationState {
  base: { lat: number; lon: number };
  source: BaseSource;
}

export interface JoinRequest {
  type: "join_operation";
  lat: number | null;
  lon: number | null;
}

/**
 * Build the `join_operation` intent. A null fix (denied/unavailable) sends nulls, which the backend
 * reads as "use the configured default" (ADR-0025 fallback) — keeping headless/CI deterministic.
 */
export function buildJoinRequest(fix: GeoFix): JoinRequest {
  return fix === null
    ? { type: "join_operation", lat: null, lon: null }
    : { type: "join_operation", lat: fix.lat, lon: fix.lon };
}

const SOURCES: BaseSource[] = ["geolocation", "default", "override"];

/** Parse an `operation` frame into state, or null for any other / malformed message. */
export function parseOperationMessage(msg: unknown): OperationState | null {
  if (typeof msg !== "object" || msg === null) return null;
  const m = msg as { type?: unknown; base?: unknown; source?: unknown };
  if (m.type !== "operation") return null;
  const base = m.base as { lat?: unknown; lon?: unknown } | undefined;
  if (!base || typeof base.lat !== "number" || typeof base.lon !== "number") return null;
  if (!SOURCES.includes(m.source as BaseSource)) return null;
  return { base: { lat: base.lat, lon: base.lon }, source: m.source as BaseSource };
}

// Half-width of the minimap operating box, in degrees, on each side of the base. Matches the prior
// fixed box (~0.04 deg ≈ 4.4 km) so a default-base session renders exactly as before.
export const DEFAULT_REGION_HALF_SPAN_DEG = 0.04;

/** A minimap operating-region box centered on the operation base (replaces the prior fixed box). */
export function regionAround(
  base: { lat: number; lon: number },
  halfSpanDeg: number = DEFAULT_REGION_HALF_SPAN_DEG,
): Bounds {
  return {
    west: base.lon - halfSpanDeg,
    east: base.lon + halfSpanDeg,
    south: base.lat - halfSpanDeg,
    north: base.lat + halfSpanDeg,
  };
}
