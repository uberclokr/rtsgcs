// Control groups (Slice 4), pure. RTS-style: Ctrl+1–9 binds the current selection to a slot, 1–9
// recalls it, and a quick second recall of the same slot (double-tap) focuses the camera on it.
// Stored sysids are kept as-is; the caller intersects with live/commandable units on recall.

export type ControlGroups = Record<number, number[]>;

/** Bind a slot to a snapshot of the current selection (replaces any prior binding). */
export function assignGroup(groups: ControlGroups, slot: number, sysids: number[]): ControlGroups {
  return { ...groups, [slot]: [...sysids] };
}

/** The sysids bound to a slot, or empty if nothing is bound there. */
export function recallGroup(groups: ControlGroups, slot: number): number[] {
  return groups[slot] ?? [];
}

export const DOUBLE_TAP_MS = 400; // a second recall of the same slot within this window focuses

export interface Tap {
  group: number;
  t: number; // wall-clock ms of the recall
}

/** Whether recalling `group` at `now` is a double-tap of the previous recall (`prev`). */
export function isDoubleTap(
  prev: Tap | null,
  group: number,
  now: number,
  windowMs = DOUBLE_TAP_MS,
): boolean {
  return prev != null && prev.group === group && now - prev.t < windowMs;
}
