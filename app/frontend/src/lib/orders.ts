// Order intents (frontend → backend) + order-status tracking (backend → frontend). Pure.
export interface Waypoint {
  lat: number;
  lon: number;
  alt: number;
}

export interface OrderStatus {
  lifecycle: string;
  order: string | null;
  chain: Waypoint[]; // remaining waypoints of an in-flight chain (Slice 5), backend-authoritative
}
export type OrderStatusState = Record<number, OrderStatus>;

export function orderStatusReducer(
  state: OrderStatusState,
  msg: {
    type: string;
    sysid?: number;
    lifecycle?: string;
    order?: string | null;
    chain?: Waypoint[];
  },
): OrderStatusState {
  if (msg.type === "order_status" && msg.sysid != null) {
    return {
      ...state,
      [msg.sysid]: { lifecycle: msg.lifecycle!, order: msg.order ?? null, chain: msg.chain ?? [] },
    };
  }
  return state;
}

export function launchOrder(sysids: number[], alt = 30) {
  return { type: "order", order: "launch", sysids, params: { alt } };
}

export function moveOrder(sysids: number[], lat: number, lon: number, alt = 30) {
  return { type: "order", order: "move", sysids, params: { lat, lon, alt } };
}

/** Force-disarm (the GCS's terrain-crash safety reaction, ADR-0005; also a manual Stop). */
export function disarmOrder(sysids: number[]) {
  return { type: "order", order: "disarm", sysids };
}

/** Order verbs that carry no params: Stop, Loiter/Hold, RTL, Land (Slice 4). */
export type Verb = "stop" | "loiter" | "rtl" | "land";
export function verbOrder(verb: Verb, sysids: number[]) {
  return { type: "order", order: verb, sysids };
}

/** Shift-right-click: append a waypoint to each unit's chain (Slice 5). */
export function chainAppendOrder(sysids: number[], lat: number, lon: number, alt = 30) {
  return { type: "order", order: "chain_append", sysids, params: { lat, lon, alt } };
}

/** Loiter-here (ADR-0020 radial menu, empty terrain): hold a *chosen* point — hover for a copter,
 *  orbit for fixed-wing — as distinct from Loiter, which holds the current position. */
export function loiterHereOrder(sysids: number[], lat: number, lon: number, alt = 30) {
  return { type: "order", order: "loiter_here", sysids, params: { lat, lon, alt } };
}

/** Selected units that must Launch before they can Move (anything not airborne). */
export function needsLaunch(sysids: number[], status: OrderStatusState): number[] {
  return sysids.filter((id) => (status[id]?.lifecycle ?? "grounded") !== "airborne");
}
