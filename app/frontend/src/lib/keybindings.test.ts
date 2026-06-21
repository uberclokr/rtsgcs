import { describe, it, expect } from "vitest";
import {
  DEFAULT_KEYMAP,
  KEY_ACTIONS,
  detectConflicts,
  rebind,
  serialize,
  deserialize,
  resolveAction,
  isDisarmSafe,
  keysEqual,
  type Keymap,
} from "./keybindings";

describe("keybindings", () => {
  it("defaults mirror the previously hard-coded bindings", () => {
    expect(DEFAULT_KEYMAP).toEqual({
      stop: "x",
      loiter: "h",
      rtl: "r",
      land: "l",
      disarm: "Backspace",
      toggleMenu: "`",
      toggleFollow: "f",
    });
    // every action has a binding
    for (const a of KEY_ACTIONS) expect(typeof DEFAULT_KEYMAP[a]).toBe("string");
  });

  it("detectConflicts flags a duplicate key and is clean for the defaults", () => {
    expect(detectConflicts(DEFAULT_KEYMAP)).toEqual([]);
    const clashed: Keymap = { ...DEFAULT_KEYMAP, loiter: "x" }; // x already = stop
    const conflicts = detectConflicts(clashed);
    expect(conflicts).toHaveLength(1);
    expect(conflicts[0].key).toBe("x");
    expect(conflicts[0].actions.sort()).toEqual(["loiter", "stop"]);
  });

  it("rebind changes a binding when the key is free", () => {
    const res = rebind(DEFAULT_KEYMAP, "loiter", "g");
    expect(res.ok).toBe(true);
    if (res.ok) expect(res.map.loiter).toBe("g");
  });

  it("rebind refuses a key already bound to another action", () => {
    const res = rebind(DEFAULT_KEYMAP, "loiter", "r"); // r = rtl
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error).toMatch(/already bound/i);
  });

  it("rebind keeps Disarm deliberate — refuses a bare letter, allows Backspace/Delete", () => {
    expect(rebind(DEFAULT_KEYMAP, "disarm", "k").ok).toBe(false);
    expect(isDisarmSafe("k")).toBe(false);
    expect(isDisarmSafe("Delete")).toBe(true);
    const ok = rebind(DEFAULT_KEYMAP, "disarm", "Delete");
    expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.map.disarm).toBe("Delete");
  });

  it("serialize/deserialize round-trips, and bad/empty input falls back to defaults", () => {
    const custom: Keymap = { ...DEFAULT_KEYMAP, stop: "z" };
    expect(deserialize(serialize(custom))).toEqual(custom);
    expect(deserialize(null)).toEqual(DEFAULT_KEYMAP);
    expect(deserialize("not json")).toEqual(DEFAULT_KEYMAP);
    // partial stored map keeps its overrides, defaults the rest
    expect(deserialize(JSON.stringify({ rtl: "p" }))).toEqual({ ...DEFAULT_KEYMAP, rtl: "p" });
  });

  it("resolveAction maps an event to the right action, case-insensitively", () => {
    expect(resolveAction(DEFAULT_KEYMAP, { key: "x" })).toBe("stop");
    expect(resolveAction(DEFAULT_KEYMAP, { key: "X" })).toBe("stop"); // case-insensitive
    expect(resolveAction(DEFAULT_KEYMAP, { key: "Backspace" })).toBe("disarm");
    expect(resolveAction(DEFAULT_KEYMAP, { key: "`" })).toBe("toggleMenu");
    expect(resolveAction(DEFAULT_KEYMAP, { key: "f" })).toBe("toggleFollow");
  });

  it("resolveAction ignores modifier-held events and unknown keys", () => {
    expect(resolveAction(DEFAULT_KEYMAP, { key: "x", ctrlKey: true })).toBeNull();
    expect(resolveAction(DEFAULT_KEYMAP, { key: "x", metaKey: true })).toBeNull();
    expect(resolveAction(DEFAULT_KEYMAP, { key: "q" })).toBeNull();
  });

  it("resolveAction follows a rebind", () => {
    const r = rebind(DEFAULT_KEYMAP, "rtl", "g");
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(resolveAction(r.map, { key: "g" })).toBe("rtl");
      expect(resolveAction(r.map, { key: "r" })).toBeNull(); // old key freed
    }
  });

  it("keysEqual treats letters case-insensitively but named keys exactly", () => {
    expect(keysEqual("X", "x")).toBe(true);
    expect(keysEqual("Backspace", "backspace")).toBe(false);
  });
});
