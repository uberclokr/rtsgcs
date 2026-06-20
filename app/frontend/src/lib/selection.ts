// Selection model (pure). One function handles click and box-select uniformly via modifiers,
// so the Cesium layer just supplies the picked sysids + which keys were held.
import type { UnitsState } from "@/lib/units";

export type Selection = number[];

/** Sysids that can be command-selected: only commandable units (ADR-0011). */
export function selectableSysids(units: UnitsState): number[] {
  return Object.values(units)
    .filter((u) => u.commandable)
    .map((u) => u.sysid);
}

export interface Modifiers {
  shift?: boolean;
  ctrl?: boolean;
}

export function applySelect(
  current: Selection,
  picked: number[],
  mods: Modifiers,
): Selection {
  if (mods.ctrl) {
    const next = new Set(current);
    for (const id of picked) {
      if (next.has(id)) next.delete(id);
      else next.add(id);
    }
    return [...next];
  }
  if (mods.shift) {
    return [...new Set([...current, ...picked])];
  }
  return [...picked];
}
