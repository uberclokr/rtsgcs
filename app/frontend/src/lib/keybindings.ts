// Customizable keyboard shortcuts (Phase 2 Slice 11, Gitea #12). The Slice-4 order verbs and the
// menu/follow toggles are no longer hard-coded: this is the persisted action→key map, plus the pure
// logic the settings UI and the page keyboard handler share (defaults, conflict detection, a guarded
// rebind, (de)serialization, and event→action resolution). No React, no DOM — unit-testable.
//
// Control-group keys (digits 1–9, Ctrl+digit) stay positional and are intentionally NOT rebindable.

import type { Verb } from "@/lib/orders";

/** A rebindable action: the four order verbs plus the two UI toggles. */
export type KeyAction = "stop" | "loiter" | "rtl" | "land" | "disarm" | "toggleMenu" | "toggleFollow";

export const KEY_ACTIONS: KeyAction[] = [
  "stop",
  "loiter",
  "rtl",
  "land",
  "disarm",
  "toggleMenu",
  "toggleFollow",
];

/** Human labels for the settings UI. */
export const ACTION_LABELS: Record<KeyAction, string> = {
  stop: "Stop",
  loiter: "Hold / Loiter",
  rtl: "Return to launch",
  land: "Land",
  disarm: "Disarm (safety)",
  toggleMenu: "Toggle menu",
  toggleFollow: "Follow camera",
};

/** The actions that map onto an order Verb (the rest are local UI toggles). */
export const VERB_ACTIONS: Partial<Record<KeyAction, Verb>> = {
  stop: "stop",
  loiter: "loiter",
  rtl: "rtl",
  land: "land",
};

export type Keymap = Record<KeyAction, string>;

/** The defaults mirror the previously hard-coded bindings (page.tsx VERB_KEYS + Backspace/`/f). */
export const DEFAULT_KEYMAP: Keymap = {
  stop: "x",
  loiter: "h",
  rtl: "r",
  land: "l",
  disarm: "Backspace",
  toggleMenu: "`",
  toggleFollow: "f",
};

// Disarm stays deliberate (#12): it may only sit on a named "hard" key, never a bare letter that
// could fire mid-flight by a stray keypress. Backspace/Delete require intent and aren't typed in flow.
const SAFE_DISARM_KEYS = new Set(["Backspace", "Delete"]);

export function isDisarmSafe(key: string): boolean {
  return SAFE_DISARM_KEYS.has(key);
}

/** Single printable characters compare case-insensitively; named keys (Backspace, `, Escape) exact. */
export function normalizeKey(key: string): string {
  return key.length === 1 ? key.toLowerCase() : key;
}

export function keysEqual(a: string, b: string): boolean {
  return normalizeKey(a) === normalizeKey(b);
}

export const STORAGE_KEY = "rtsgcs:keymap";

export interface Conflict {
  key: string;
  actions: KeyAction[];
}

/** Every key bound to more than one action (the settings UI flags these). */
export function detectConflicts(map: Keymap): Conflict[] {
  const byKey = new Map<string, KeyAction[]>();
  for (const a of KEY_ACTIONS) {
    const k = normalizeKey(map[a]);
    byKey.set(k, [...(byKey.get(k) ?? []), a]);
  }
  return [...byKey.entries()]
    .filter(([, acts]) => acts.length > 1)
    .map(([key, actions]) => ({ key, actions }));
}

export type RebindResult = { ok: true; map: Keymap } | { ok: false; error: string };

/** Rebind one action to a key, refusing an unsafe Disarm or a key already taken by another action. */
export function rebind(map: Keymap, action: KeyAction, key: string): RebindResult {
  if (!key || key === "Unidentified" || key === " ") {
    return { ok: false, error: "unrecognized key" };
  }
  if (action === "disarm" && !isDisarmSafe(key)) {
    return { ok: false, error: "Disarm must stay on Backspace or Delete" };
  }
  const clash = KEY_ACTIONS.find((a) => a !== action && keysEqual(map[a], key));
  if (clash) return { ok: false, error: `already bound to ${ACTION_LABELS[clash]}` };
  return { ok: true, map: { ...map, [action]: key } };
}

export function serialize(map: Keymap): string {
  return JSON.stringify(map);
}

/** Parse a stored map, keeping any valid per-action overrides and falling back to defaults otherwise. */
export function deserialize(raw: string | null | undefined): Keymap {
  if (!raw) return { ...DEFAULT_KEYMAP };
  try {
    const parsed = JSON.parse(raw) as Partial<Record<KeyAction, unknown>>;
    const out: Keymap = { ...DEFAULT_KEYMAP };
    for (const a of KEY_ACTIONS) {
      if (typeof parsed?.[a] === "string" && parsed[a]) out[a] = parsed[a] as string;
    }
    return out;
  } catch {
    return { ...DEFAULT_KEYMAP };
  }
}

/** A display string for a bound key ("Backspace" → "⌫", "`" → "`"). */
export function keyLabel(key: string): string {
  if (key === "Backspace") return "⌫ Backspace";
  if (key === "Delete") return "⌦ Delete";
  if (key === " ") return "Space";
  return key.length === 1 ? key.toUpperCase() : key;
}

/**
 * Resolve a keyboard event to a rebindable action, or null. Modifier-held events are never these
 * actions (Ctrl/Meta are reserved for control groups and the browser); digit handling is separate.
 */
export function resolveAction(
  map: Keymap,
  e: { key: string; ctrlKey?: boolean; metaKey?: boolean },
): KeyAction | null {
  if (e.ctrlKey || e.metaKey) return null;
  for (const a of KEY_ACTIONS) {
    if (keysEqual(map[a], e.key)) return a;
  }
  return null;
}
