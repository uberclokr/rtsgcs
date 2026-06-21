// Cruise altitude (CONTEXT.md, Slice 12): the persistent AGL a selection's tap-Move flies to,
// settable per unit and clamped to a configured maximum (DRONE_MAX_HEIGHT, Slice 9). Pure logic —
// per-unit state get/set/clamp and resolving the value for a whole selection. The Cesium layer and
// page wire this in; radialMenu.cruiseAgl() reads the resolved selection value through the existing
// hook. State is keyed by sysid so it persists across de-/re-selection and control-group recall.

import { DEFAULT_CRUISE_AGL } from "@/lib/radialMenu";

export { DEFAULT_CRUISE_AGL };

/** Per-unit persistent cruise AGL (m), keyed by sysid. A unit with no entry uses the default. */
export type CruiseAglState = Record<number, number>;

/** Clamp a cruise AGL to [0, droneMaxHeight] (the in-flight ceiling, Slice 9 / ADR-0016). */
export function clampCruiseAgl(agl: number, droneMaxHeight: number): number {
  return Math.max(0, Math.min(droneMaxHeight, agl));
}

/** A unit's stored cruise AGL, or the default if it has none. */
function unitCruiseAgl(state: CruiseAglState, sysid: number): number {
  return state[sysid] ?? DEFAULT_CRUISE_AGL;
}

/**
 * The cruise AGL to display/fly for the current selection: the shared value when every selected
 * unit agrees, otherwise the default (a mixed selection has no single cruise altitude to edit). An
 * empty selection is the default too.
 */
export function selectionCruiseAgl(state: CruiseAglState, sysids: number[]): number {
  if (sysids.length === 0) return DEFAULT_CRUISE_AGL;
  const first = unitCruiseAgl(state, sysids[0]);
  return sysids.every((id) => unitCruiseAgl(state, id) === first) ? first : DEFAULT_CRUISE_AGL;
}

/**
 * Set a clamped cruise AGL for every selected unit, returning a new state (prior state untouched so
 * other units' values survive). An empty selection is a no-op.
 */
export function applyCruiseAgl(
  state: CruiseAglState,
  sysids: number[],
  agl: number,
  droneMaxHeight: number,
): CruiseAglState {
  if (sysids.length === 0) return state;
  const clamped = clampCruiseAgl(agl, droneMaxHeight);
  const next = { ...state };
  for (const id of sysids) next[id] = clamped;
  return next;
}
