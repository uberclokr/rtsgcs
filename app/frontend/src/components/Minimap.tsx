"use client";
// RTS minimap (Slice 6): unit dots over a fixed geographic region; clicking navigates the main
// camera there. Projection math is the pure lib/minimap helpers.
import { project, unproject, type Bounds } from "@/lib/minimap";
import type { UnitsState } from "@/lib/units";
import type { Selection } from "@/lib/selection";

const SIZE = 184; // px, square

export default function Minimap({
  units,
  selected,
  bounds,
  onNavigate,
}: {
  units: UnitsState;
  selected: Selection;
  bounds: Bounds;
  onNavigate: (lon: number, lat: number) => void;
}) {
  const sel = new Set(selected);

  const handleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const { lon, lat } = unproject((e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height, bounds);
    onNavigate(lon, lat);
  };

  return (
    <div
      onClick={handleClick}
      title="click to move the camera here"
      className="absolute bottom-3 right-3 z-10 cursor-crosshair overflow-hidden rounded border border-white/20 bg-black/60 backdrop-blur"
      style={{ width: SIZE, height: SIZE }}
    >
      {Object.values(units).map((u) => {
        const p = project(u.lon, u.lat, bounds);
        const isSel = sel.has(u.sysid);
        return (
          <div
            key={u.sysid}
            className="pointer-events-none absolute rounded-full"
            style={{
              left: p.x * SIZE - 3,
              top: p.y * SIZE - 3,
              width: 6,
              height: 6,
              background: isSel ? "#ffd400" : "#00ffcc",
              outline: "1px solid rgba(0,0,0,0.7)",
            }}
          />
        );
      })}
      <div className="pointer-events-none absolute left-1 top-0.5 font-mono text-[10px] tracking-wide text-white/50">
        MINIMAP
      </div>
    </div>
  );
}
