"use client";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { useMAVLink } from "@/hooks/useMAVLink";
import { selectableSysids, type Selection } from "@/lib/selection";
import {
  launchOrder,
  moveOrder,
  disarmOrder,
  verbOrder,
  chainAppendOrder,
  needsLaunch,
  type Verb,
} from "@/lib/orders";
import {
  assignGroup,
  recallGroup,
  isDoubleTap,
  type ControlGroups,
  type Tap,
} from "@/lib/controlGroups";

const CesiumViewer = dynamic(() => import("@/components/CesiumViewer"), { ssr: false });
const CRUISE_ALT = 30; // m relative

// Order-verb keyboard shortcuts (act on the current selection). Disarm is Backspace (deliberate).
const VERB_KEYS: Record<string, Verb> = { s: "stop", h: "loiter", r: "rtl", l: "land" };

export interface CameraFocus {
  sysids: number[];
  nonce: number; // bump to re-trigger a fly-to even for the same group
}

export default function Home() {
  const { units, orderStatus, connected, sendOrder } = useMAVLink();
  const [selected, setSelected] = useState<Selection>([]);
  const [groups, setGroups] = useState<ControlGroups>({});
  const [cameraFocus, setCameraFocus] = useState<CameraFocus>({ sysids: [], nonce: 0 });
  const [pendingMove, setPendingMove] = useState<{ lat: number; lon: number; grounded: number[] } | null>(null);
  const count = Object.keys(units).length;

  // Right-click moves the selection; Shift+right-click appends a waypoint to its chain (Slice 5).
  // Either way a grounded unit gets the Launch prompt first — no silent arm.
  const handleMoveRequest = (lat: number, lon: number, shift = false) => {
    if (selected.length === 0) return;
    const grounded = needsLaunch(selected, orderStatus);
    if (grounded.length > 0) {
      setPendingMove({ lat, lon, grounded }); // prompt before arming anything
    } else if (shift) {
      sendOrder(chainAppendOrder(selected, lat, lon, CRUISE_ALT));
    } else {
      sendOrder(moveOrder(selected, lat, lon, CRUISE_ALT));
    }
  };

  // Latest state for the once-registered keyboard handler to read without re-binding.
  const selectedRef = useRef(selected);
  const groupsRef = useRef(groups);
  const unitsRef = useRef(units);
  const lastTapRef = useRef<Tap | null>(null);
  useEffect(() => {
    selectedRef.current = selected;
    groupsRef.current = groups;
    unitsRef.current = units;
  });

  // Order verbs + control groups (Slice 4). Selection clicks (Ctrl+A / Escape) stay in CesiumViewer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const sel = selectedRef.current;

      if (/^[1-9]$/.test(e.key)) {
        const slot = Number(e.key);
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault(); // Ctrl+digit switches tabs in some browsers — claim it
          setGroups((g) => assignGroup(g, slot, sel));
        } else {
          const live = new Set(selectableSysids(unitsRef.current));
          const members = recallGroup(groupsRef.current, slot).filter((id) => live.has(id));
          setSelected(members);
          const now = Date.now();
          if (members.length && isDoubleTap(lastTapRef.current, slot, now)) {
            setCameraFocus((c) => ({ sysids: members, nonce: c.nonce + 1 }));
          }
          lastTapRef.current = { group: slot, t: now };
        }
        return;
      }

      if (e.ctrlKey || e.metaKey || !sel.length) return; // verbs need a plain key + a selection
      const verb = VERB_KEYS[e.key.toLowerCase()];
      if (verb) sendOrder(verbOrder(verb, sel));
      else if (e.key === "Backspace") {
        e.preventDefault();
        sendOrder(disarmOrder(sel));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [sendOrder]);

  return (
    <main className="relative h-screen w-screen overflow-hidden">
      <CesiumViewer
        units={units}
        selected={selected}
        onSelect={setSelected}
        orderStatus={orderStatus}
        onMoveRequest={handleMoveRequest}
        onCrash={(sysids) => sendOrder(disarmOrder(sysids))}
        cameraFocus={cameraFocus}
      />
      <div className="pointer-events-none absolute left-3 top-3 z-10 rounded bg-black/60 px-3 py-2 font-mono text-sm backdrop-blur">
        <div className="font-bold tracking-wide">RTSGCS</div>
        <div className={connected ? "text-emerald-400" : "text-red-400"}>
          {connected ? "● connected" : "○ disconnected"}
        </div>
        <div className="text-white/70">units: {count}</div>
        <div className="text-amber-300">selected: {selected.length}</div>
        {Object.keys(groups).length > 0 && (
          <div className="text-sky-300">
            groups: {Object.keys(groups).map(Number).sort((a, b) => a - b).join(",")}
          </div>
        )}
      </div>

      <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded bg-black/50 px-3 py-1.5 font-mono text-xs text-white/60 backdrop-blur">
        right-click move · shift+right-click queue waypoint · S stop · H hold · R rtl · L land · ⌫ disarm · Ctrl+1-9 set group · 1-9 recall
      </div>

      {pendingMove && (
        <div className="absolute inset-0 z-30 flex items-center justify-center bg-black/40">
          <div className="rounded-lg border border-white/20 bg-black/80 p-5 font-mono text-sm">
            <p className="mb-3">
              {pendingMove.grounded.length} selected unit
              {pendingMove.grounded.length > 1 ? "s are" : " is"} grounded — Launch them?
            </p>
            <div className="flex justify-end gap-2">
              <button
                className="rounded bg-white/10 px-3 py-1 hover:bg-white/20"
                onClick={() => setPendingMove(null)}
              >
                Cancel
              </button>
              <button
                className="rounded bg-emerald-600 px-3 py-1 hover:bg-emerald-500"
                onClick={() => {
                  sendOrder(launchOrder(pendingMove.grounded, CRUISE_ALT));
                  setPendingMove(null);
                }}
              >
                Launch
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
