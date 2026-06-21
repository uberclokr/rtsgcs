// Action visuals (Slice 15, PRD story 14): pure derivation of the RTS "what was this unit ordered
// to do" indicators — an animated destination marker plus a multi-segment path line — from the
// backend-authoritative order_status (order + remaining waypoint chain) and the unit's live position.
// No Cesium here: this maps domain state to plain lat/lon/alt vertices the renderer mounts.

import type { OrderStatus, Waypoint } from "@/lib/orders";

/** A geographic point the renderer will place; alt is metres AGL over the terrain beneath it. */
export interface GeoPoint {
  lat: number;
  lon: number;
  alt: number;
}

/** What to draw for one unit's active order, or null when there is nothing to show. */
export interface ActionVisual {
  /** The ultimate destination to mark (last waypoint of the chain, or a single Move target). */
  destination: GeoPoint;
  /** Ordered path-line vertices: current position first, then each remaining waypoint in order. */
  path: GeoPoint[];
}

/**
 * A single Move is a GUIDED goto the backend does not echo back in order_status (only `order:"move"`
 * with an empty chain). The frontend therefore remembers the target it sent so the marker has a
 * place to sit; `actionVisualFor` consumes it. A chain is fully self-describing from order_status.
 */
export interface MoveTarget {
  lat: number;
  lon: number;
  alt: number;
}

/**
 * Orders that own a destination indicator. A waypoint chain and a single Move are positional; verbs
 * like loiter/rtl/land and the bare lifecycle states are not — they get no marker/path.
 */
function isPositionalOrder(order: string | null): boolean {
  return order === "chain" || order === "move";
}

/**
 * Derive the destination marker + path line for one unit, or null to clear the indicators.
 *
 * Clears (returns null) when the order has completed or been overridden: the executor drops the
 * order back to a non-positional value (idle/loiter/rtl/land) on completion, and a new Move replaces
 * the chain — both of which fall out of the rules below. A `move` with no remembered target (e.g.
 * after a refresh that lost local state, Slice 7) also clears rather than guess a position.
 */
export function actionVisualFor(
  pos: GeoPoint,
  status: OrderStatus | undefined,
  moveTarget?: MoveTarget | null,
): ActionVisual | null {
  if (!status || !isPositionalOrder(status.order)) return null;

  if (status.order === "chain") {
    const chain = status.chain;
    if (chain.length === 0) return null; // chain finished draining → nothing left to show
    const waypoints: GeoPoint[] = chain.map((wp: Waypoint) => ({ lat: wp.lat, lon: wp.lon, alt: wp.alt }));
    return {
      destination: waypoints[waypoints.length - 1],
      path: [pos, ...waypoints],
    };
  }

  // order === "move": one-hop GUIDED goto. Use the remembered target, or clear if we have none.
  if (!moveTarget) return null;
  const dest: GeoPoint = { lat: moveTarget.lat, lon: moveTarget.lon, alt: moveTarget.alt };
  return { destination: dest, path: [pos, dest] };
}
