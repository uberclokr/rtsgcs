// Radial order menu (ADR-0020): the shared right-click interaction primitive. Right-click is
// overloaded by *gesture* and by *what is under the cursor*:
//   - a TAP (quick release, no drag) issues a Go-to (Move) at the selection's cruise altitude;
//   - a HOLD raises a radial action menu whose option is chosen on RELEASE — releasing over the
//     centre/empty space cancels. The menu is context-sensitive (entity under cursor vs empty
//     terrain). This module is the pure, Cesium-free core: gesture discrimination, the
//     context→option-set mapping, and release-position→option selection. Slice 23 (infrastructure
//     actions) reuses it by extending the option sets per context — it invents no new gesture.

/** Default cruise AGL (m) for a tap Go-to until Slice 12 builds real per-selection cruise altitude.
 *  The wiring reads an optional selection.cruise_agl if present, else this constant. */
export const DEFAULT_CRUISE_AGL = 30;

/** Hold this long (ms) without releasing to raise the menu instead of issuing a tap Go-to. */
export const HOLD_MS = 250;

/** Move farther than this (px) between down and up and it is a drag, never a tap (still cancels). */
export const TAP_MOVE_PX = 6;

/** Inside this radius (px) from the menu centre a release selects nothing — i.e. cancels. */
export const MENU_DEADZONE_PX = 28;

/** What the cursor was over when the gesture began — drives which actions the menu offers. */
export type RadialContext = "entity" | "empty";

/** One selectable wedge of the radial menu. `id` is dispatched; `label` is shown around the cursor. */
export interface RadialOption {
  id: string;
  label: string;
}

// Empty-terrain actions (CONTEXT.md): Loiter-here (hold a chosen point) and Focus / POI (frame a
// ground point + drop a marker; no aircraft). Move-here is the explicit menu equivalent of a tap.
const EMPTY_OPTIONS: RadialOption[] = [
  { id: "move", label: "Move-here" },
  { id: "loiter_here", label: "Loiter-here" },
  { id: "focus_poi", label: "Focus-POI" },
];

// Entity-under-cursor actions (ADR-0021 targetable entities; full set lands in Slice 23). Kept
// deliberately distinct from the empty set so the menu is visibly context-sensitive today.
const ENTITY_OPTIONS: RadialOption[] = [
  { id: "orbit", label: "Orbit" },
  { id: "gimbal_lock", label: "Gimbal-lock" },
  { id: "move", label: "Move-here" },
];

/** The option set for a given context. Entity and empty terrain intentionally differ. */
export function optionsForContext(ctx: RadialContext): RadialOption[] {
  return ctx === "entity" ? ENTITY_OPTIONS : EMPTY_OPTIONS;
}

export interface GesturePoint {
  x: number;
  y: number;
  t: number; // ms timestamp (event time or performance.now())
}

/** A right-click is a TAP if released quickly and without dragging; otherwise a HOLD (menu). */
export function classifyGesture(
  down: GesturePoint,
  up: GesturePoint,
  holdMs = HOLD_MS,
  movePx = TAP_MOVE_PX,
): "tap" | "hold" {
  const dt = up.t - down.t;
  const moved = Math.hypot(up.x - down.x, up.y - down.y);
  return dt < holdMs && moved <= movePx ? "tap" : "hold";
}

/** True once a press has been held long enough to raise the menu (drives the show-on-hold timer). */
export function isHeldLongEnough(downT: number, nowT: number, holdMs = HOLD_MS): boolean {
  return nowT - downT >= holdMs;
}

/** Lay options out as equal wedges starting at the top (12 o'clock) and going clockwise. The angle
 *  is measured the same way (0 = up, increasing clockwise), so screen and option indices agree. */
export function angleForOption(index: number, count: number): number {
  return count > 0 ? (index * 2 * Math.PI) / count : 0;
}

/** Screen offset (dx,dy from centre) where an option's label sits, at the given ring radius. dy is
 *  negative-up to match screen coordinates (y grows downward). */
export function optionOffset(index: number, count: number, radius: number): { dx: number; dy: number } {
  const a = angleForOption(index, count);
  return { dx: Math.sin(a) * radius, dy: -Math.cos(a) * radius };
}

/** Map a release position (relative to the menu centre) to the option under it, or null to cancel.
 *  A release inside the deadzone — or with no options — cancels (returns null). */
export function optionAtRelease(
  options: RadialOption[],
  dx: number,
  dy: number,
  deadzonePx = MENU_DEADZONE_PX,
): RadialOption | null {
  if (options.length === 0) return null;
  const r = Math.hypot(dx, dy);
  if (r < deadzonePx) return null; // released over the centre → cancel
  // Angle from 12 o'clock, clockwise, normalized to [0, 2π).
  let angle = Math.atan2(dx, -dy);
  if (angle < 0) angle += 2 * Math.PI;
  const wedge = (2 * Math.PI) / options.length;
  const index = Math.round(angle / wedge) % options.length;
  return options[index];
}

/** The cruise AGL to fly a tap Go-to at: an explicit per-selection cruise_agl (Slice 12) if present,
 *  else the project default. The single hook Slice 12 plugs into. */
export function cruiseAgl(selection?: { cruise_agl?: number }): number {
  return selection?.cruise_agl ?? DEFAULT_CRUISE_AGL;
}
