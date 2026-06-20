"use client";
import dynamic from "next/dynamic";
import { useMAVLink } from "@/hooks/useMAVLink";

// Cesium needs `window`, so the globe is client-only.
const CesiumViewer = dynamic(() => import("@/components/CesiumViewer"), { ssr: false });

export default function Home() {
  const { units, connected } = useMAVLink();
  const count = Object.keys(units).length;

  return (
    <main className="relative h-screen w-screen overflow-hidden">
      <CesiumViewer units={units} />
      <div className="pointer-events-none absolute left-3 top-3 z-10 rounded bg-black/60 px-3 py-2 font-mono text-sm backdrop-blur">
        <div className="font-bold tracking-wide">RTSGCS</div>
        <div className={connected ? "text-emerald-400" : "text-red-400"}>
          {connected ? "● connected" : "○ disconnected"}
        </div>
        <div className="text-white/70">units: {count}</div>
      </div>
    </main>
  );
}
