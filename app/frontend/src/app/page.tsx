"use client";
import dynamic from "next/dynamic";
import { useState } from "react";
import { useMAVLink } from "@/hooks/useMAVLink";
import type { Selection } from "@/lib/selection";

// Cesium needs `window`, so the globe is client-only.
const CesiumViewer = dynamic(() => import("@/components/CesiumViewer"), { ssr: false });

export default function Home() {
  const { units, connected } = useMAVLink();
  const [selected, setSelected] = useState<Selection>([]);
  const count = Object.keys(units).length;

  return (
    <main className="relative h-screen w-screen overflow-hidden">
      <CesiumViewer units={units} selected={selected} onSelect={setSelected} />
      <div className="pointer-events-none absolute left-3 top-3 z-10 rounded bg-black/60 px-3 py-2 font-mono text-sm backdrop-blur">
        <div className="font-bold tracking-wide">RTSGCS</div>
        <div className={connected ? "text-emerald-400" : "text-red-400"}>
          {connected ? "● connected" : "○ disconnected"}
        </div>
        <div className="text-white/70">units: {count}</div>
        <div className="text-amber-300">selected: {selected.length}</div>
      </div>
    </main>
  );
}
