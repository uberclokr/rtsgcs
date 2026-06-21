"use client";
// Debug/config menu (Slice 7, ADR-0016). Top-left RTS build menu: pick a vehicle class, queue N
// units, then click the globe to drop them (build-and-drop). Also despawns the current selection
// (one unit or a batch), freeing their sim slots. Pure-logic queue/intent bits live in lib/spawn.ts.
import {
  type BuildQueue,
  type Substrate,
  type VehicleClass,
  dequeue,
  enqueue,
  queuedCount,
} from "@/lib/spawn";
import type { Selection } from "@/lib/selection";

const CLASSES: VehicleClass[] = ["copter", "plane", "quadplane", "rover"];
const SUBSTRATES: Substrate[] = ["mock", "sitl"];

export default function DebugMenu({
  buildQueue,
  onBuildQueueChange,
  substrate,
  onSubstrateChange,
  selected,
  onDespawn,
  onClose,
}: {
  buildQueue: BuildQueue;
  onBuildQueueChange: (q: BuildQueue) => void;
  substrate: Substrate;
  onSubstrateChange: (s: Substrate) => void;
  selected: Selection;
  onDespawn: (sysids: number[]) => void;
  onClose: () => void;
}) {
  const total = CLASSES.reduce((a, c) => a + queuedCount(buildQueue, c), 0);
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
          ? `click the globe to drop ${total} unit${total > 1 ? "s" : ""}`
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
