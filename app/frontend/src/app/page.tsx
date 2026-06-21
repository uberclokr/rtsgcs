"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { useMAVLink } from "@/hooks/useMAVLink";
import { type Selection } from "@/lib/selection";
import { launchOrder, moveOrder, disarmOrder, needsLaunch } from "@/lib/orders";

const CesiumViewer = dynamic(() => import("@/components/CesiumViewer"), { ssr: false });
const CRUISE_ALT = 30; // m relative

export default function Home() {
  const { units, orderStatus, connected, sendOrder } = useMAVLink();
  const [selected, setSelected] = useState<Selection>([]);
  const [pendingMove, setPendingMove] = useState<{ lat: number; lon: number; grounded: number[] } | null>(null);
  const count = Object.keys(units).length;

  const handleMoveRequest = (lat: number, lon: number) => {
    if (selected.length === 0) return;
    const grounded = needsLaunch(selected, orderStatus);
    if (grounded.length > 0) {
      setPendingMove({ lat, lon, grounded }); // prompt before arming anything
    } else {
      sendOrder(moveOrder(selected, lat, lon, CRUISE_ALT));
    }
  };

  return (
    <main className="relative h-screen w-screen overflow-hidden">
      <CesiumViewer
        units={units}
        selected={selected}
        onSelect={setSelected}
        orderStatus={orderStatus}
        onMoveRequest={handleMoveRequest}
        onCrash={(sysids) => sendOrder(disarmOrder(sysids))}
      />
      <div className="pointer-events-none absolute left-3 top-3 z-10 rounded bg-black/60 px-3 py-2 font-mono text-sm backdrop-blur">
        <div className="font-bold tracking-wide">RTSGCS</div>
        <div className={connected ? "text-emerald-400" : "text-red-400"}>
          {connected ? "● connected" : "○ disconnected"}
        </div>
        <div className="text-white/70">units: {count}</div>
        <div className="text-amber-300">selected: {selected.length}</div>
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
