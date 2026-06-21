// Order intents (frontend → backend) + order-status tracking (backend → frontend). Pure.
export interface OrderStatus {
  lifecycle: string;
  order: string | null;
}
export type OrderStatusState = Record<number, OrderStatus>;

export function orderStatusReducer(
  state: OrderStatusState,
  msg: { type: string; sysid?: number; lifecycle?: string; order?: string | null },
): OrderStatusState {
  if (msg.type === "order_status" && msg.sysid != null) {
    return { ...state, [msg.sysid]: { lifecycle: msg.lifecycle!, order: msg.order ?? null } };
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

/** Selected units that must Launch before they can Move (anything not airborne). */
export function needsLaunch(sysids: number[], status: OrderStatusState): number[] {
  return sysids.filter((id) => (status[id]?.lifecycle ?? "grounded") !== "airborne");
}
