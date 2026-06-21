// Frontend unit model + reducer. The backend emits already-normalized SI telemetry (ADR-0007);
// the frontend just folds each unit_telemetry message into a sysid-keyed map.

export interface Unit {
  sysid: number;
  faction: string;
  commandable: boolean;
  is_sim: boolean;
  vehicle_class?: string; // copter/plane/quadplane/rover — picks the render glyph (ADR-0024)
  lat: number;
  lon: number;
  msl_m: number;
  relative_alt_m: number;
  vx_ms: number;
  vy_ms: number;
  heading_deg: number | null;
  roll_rad?: number | null; // attitude (ADR-0024), distinct from heading-over-ground; absent pre-ATTITUDE
  pitch_rad?: number | null;
  yaw_rad?: number | null;
  time_boot_ms: number;
  lastSeen?: number; // wall-clock ms when telemetry last arrived (for staleness pruning)
}

export type UnitsState = Record<number, Unit>;

export type WsMessage =
  | { type: "unit_telemetry"; unit: Unit }
  | { type: string };

export function unitsReducer(
  state: UnitsState,
  message: WsMessage,
  now?: number,
): UnitsState {
  if (message.type === "unit_telemetry") {
    const { unit } = message as { unit: Unit };
    return { ...state, [unit.sysid]: now != null ? { ...unit, lastSeen: now } : unit };
  }
  return state;
}

/** Drop units whose telemetry hasn't arrived within ttlMs. Same reference if nothing is stale. */
export function pruneStale(state: UnitsState, now: number, ttlMs: number): UnitsState {
  const cutoff = now - ttlMs;
  const next: UnitsState = {};
  let dropped = false;
  for (const unit of Object.values(state)) {
    if (unit.lastSeen != null && unit.lastSeen < cutoff) dropped = true;
    else next[unit.sysid] = unit;
  }
  return dropped ? next : state;
}
