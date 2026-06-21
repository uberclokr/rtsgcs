// Frontend unit model + reducer. The backend emits already-normalized SI telemetry (ADR-0007);
// the frontend just folds each unit_telemetry message into a sysid-keyed map.

export interface Unit {
  sysid: number;
  faction: string;
  commandable: boolean;
  is_sim: boolean;
  lat: number;
  lon: number;
  msl_m: number;
  relative_alt_m: number;
  vx_ms: number;
  vy_ms: number;
  heading_deg: number | null;
  time_boot_ms: number;
}

export type UnitsState = Record<number, Unit>;

export type WsMessage =
  | { type: "unit_telemetry"; unit: Unit }
  | { type: string };

export function unitsReducer(state: UnitsState, message: WsMessage): UnitsState {
  if (message.type === "unit_telemetry") {
    const { unit } = message as { unit: Unit };
    return { ...state, [unit.sysid]: unit };
  }
  return state;
}
