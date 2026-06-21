"use client";
// Debug/config menu (Slice 7, ADR-0016). Top-left RTS build menu: pick a vehicle class, queue N
// units, then click the globe to drop them (build-and-drop). Also despawns the current selection
// (one unit or a batch), freeing their sim slots. Pure-logic queue/intent bits live in lib/spawn.ts.
import {
  DEFAULT_DRONE_MAX_HEIGHT,
  type BuildQueue,
  type Substrate,
  type VehicleClass,
  dequeue,
  enqueue,
  queuedCount,
} from "@/lib/spawn";
import type { Selection } from "@/lib/selection";
import {
  ACTION_LABELS,
  KEY_ACTIONS,
  detectConflicts,
  keyLabel,
  type KeyAction,
  type Keymap,
} from "@/lib/keybindings";

const CLASSES: VehicleClass[] = ["copter", "plane", "quadplane", "rover"];
const SUBSTRATES: Substrate[] = ["mock", "sitl"];

export default function DebugMenu({
  buildQueue,
  onBuildQueueChange,
  substrate,
  onSubstrateChange,
  droneMaxHeight,
  onDroneMaxHeightChange,
  selected,
  onDespawn,
  keymap,
  capturingKey,
  keyError,
  onStartCapture,
  onResetKeys,
  onClose,
}: {
  buildQueue: BuildQueue;
  onBuildQueueChange: (q: BuildQueue) => void;
  substrate: Substrate;
  onSubstrateChange: (s: Substrate) => void;
  droneMaxHeight: number;
  onDroneMaxHeightChange: (m: number) => void;
  selected: Selection;
  onDespawn: (sysids: number[]) => void;
  keymap: Keymap;
  capturingKey: KeyAction | null;
  keyError: string | null;
  onStartCapture: (action: KeyAction) => void;
  onResetKeys: () => void;
  onClose: () => void;
}) {
  const total = CLASSES.reduce((a, c) => a + queuedCount(buildQueue, c), 0);
  const conflictActions = new Set(detectConflicts(keymap).flatMap((c) => c.actions));
  return (
    <div className="absolute left-3 top-44 z-30 w-64 rounded-lg border border-white/15 bg-black/85 p-3 font-mono text-xs text-white/90 backdrop-blur">
      <div className="mb-2 flex items-center justify-between">
        <span className="font-bold tracking-wide">debug · sim orchestrator</span>
        <button className="text-white/50 hover:text-white" onClick={onClose} title="close (`)">
          ✕
        </button>
      </div>

      {/* Substrate toggle (ADR-0014): drop onto the fast mock or a real ArduPilot SITL container. */}
      <div className="mb-1 text-white/60">substrate</div>
      <div className="mb-3 flex gap-1" role="radiogroup" aria-label="sim substrate">
        {SUBSTRATES.map((s) => (
          <button
            key={s}
            role="radio"
            aria-checked={substrate === s}
            onClick={() => onSubstrateChange(s)}
            className={`flex-1 rounded px-2 py-1 uppercase tracking-wide ${
              substrate === s
                ? "bg-amber-400/90 font-bold text-black"
                : "bg-white/10 text-white/70 hover:bg-white/20"
            }`}
          >
            {s}
          </button>
        ))}
      </div>

      <div className="mb-1 text-white/60">build queue</div>
      <div className="space-y-1">
        {CLASSES.map((cls) => (
          <div key={cls} className="flex items-center justify-between gap-2">
            <span className="capitalize">{cls}</span>
            <div className="flex items-center gap-1">
              <button
                className="rounded bg-white/10 px-1.5 hover:bg-white/20"
                onClick={() => onBuildQueueChange(dequeue(buildQueue, cls))}
                aria-label={`remove one ${cls}`}
              >
                −
              </button>
              <span className="w-5 text-center tabular-nums text-amber-300">
                {queuedCount(buildQueue, cls)}
              </span>
              <button
                className="rounded bg-white/10 px-1.5 hover:bg-white/20"
                onClick={() => onBuildQueueChange(enqueue(buildQueue, cls, 1))}
                aria-label={`queue one ${cls}`}
              >
                +
              </button>
            </div>
          </div>
        ))}
      </div>

      <div className="mt-2 text-white/50">
        {total > 0
          ? `tap the globe to drop ${total} unit${total > 1 ? "s" : ""} (hold-drag up = in-flight)`
          : "queue units, then click the globe"}
      </div>
      {total > 0 && (
        <button
          className="mt-1 w-full rounded bg-white/5 py-1 text-white/60 hover:bg-white/10"
          onClick={() => onBuildQueueChange({})}
        >
          clear queue
        </button>
      )}

      {/* In-flight spawn ceiling (Slice 9, ADR-0016): the hold-drag altitude selector clamps to this. */}
      <div className="mt-3 border-t border-white/10 pt-2">
        <div className="mb-1 text-white/60">config</div>
        <label className="flex items-center justify-between gap-2">
          <span>DRONE_MAX_HEIGHT (m AGL)</span>
          <input
            type="number"
            min={1}
            max={1000}
            step={10}
            value={droneMaxHeight}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (Number.isFinite(v) && v > 0) onDroneMaxHeightChange(v);
            }}
            aria-label="DRONE_MAX_HEIGHT"
            className="w-16 rounded bg-white/10 px-1 text-right tabular-nums text-amber-300 outline-none"
          />
        </label>
        <div className="mt-0.5 text-white/40">default {DEFAULT_DRONE_MAX_HEIGHT}</div>
      </div>

      {/* Keybinds submenu (Slice 11, #12): rebind the order-verb + toggle shortcuts. Click a key to
          capture the next press; a conflict or an unsafe Disarm rebind is refused with a reason. The
          control-group digits (1–9, Ctrl+1–9) are positional and stay fixed. */}
      <div className="mt-3 border-t border-white/10 pt-2" data-testid="keybinds">
        <div className="mb-1 flex items-center justify-between">
          <span className="text-white/60">keybinds</span>
          <button className="text-white/40 hover:text-white/80" onClick={onResetKeys}>
            reset
          </button>
        </div>
        <div className="space-y-0.5">
          {KEY_ACTIONS.map((action) => {
            const capturing = capturingKey === action;
            const conflicted = conflictActions.has(action);
            return (
              <div key={action} className="flex items-center justify-between gap-2">
                <span>{ACTION_LABELS[action]}</span>
                <button
                  onClick={() => onStartCapture(action)}
                  aria-label={`rebind ${ACTION_LABELS[action]}`}
                  data-testid={`keybind-${action}`}
                  className={`min-w-16 rounded px-2 py-0.5 text-center ${
                    capturing
                      ? "bg-cyan-400/90 font-bold text-black"
                      : conflicted
                        ? "bg-rose-700/70 text-white"
                        : "bg-white/10 text-amber-300 hover:bg-white/20"
                  }`}
                >
                  {capturing ? "press a key…" : keyLabel(keymap[action])}
                </button>
              </div>
            );
          })}
        </div>
        {keyError && (
          <div className="mt-1 text-rose-300" data-testid="keybind-error">
            {keyError}
          </div>
        )}
        {capturingKey && <div className="mt-1 text-white/40">press a key (Esc cancels)</div>}
      </div>

      <div className="mt-3 border-t border-white/10 pt-2">
        <button
          className="w-full rounded bg-rose-700/70 py-1 text-white hover:bg-rose-600/80 disabled:opacity-40"
          disabled={selected.length === 0}
          onClick={() => onDespawn(selected)}
        >
          despawn selected ({selected.length})
        </button>
      </div>
    </div>
  );
}
