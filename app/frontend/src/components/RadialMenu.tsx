"use client";
// Presentational radial order menu (ADR-0020). Renders the option labels of `options` arranged in a
// ring around the (cx,cy) screen point where the right-click hold began. It is purely visual: the
// gesture logic and the release-position→option mapping live in lib/radialMenu and are committed by
// the caller on pointer-up. `highlightId` lets the caller show which wedge the cursor is currently
// over (the one that would be chosen on release).
import { optionOffset, type RadialOption } from "@/lib/radialMenu";

const RING_RADIUS = 64; // px from centre to each option label

export default function RadialMenu({
  cx,
  cy,
  options,
  highlightId,
}: {
  cx: number;
  cy: number;
  options: RadialOption[];
  highlightId?: string | null;
}) {
  return (
    <div
      data-testid="radial-menu"
      className="pointer-events-none absolute inset-0 z-40"
      aria-hidden
    >
      {/* centre dot = the held point / cancel zone */}
      <div
        className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/80 ring-2 ring-black/60"
        style={{ left: cx, top: cy }}
      />
      {options.map((o, i) => {
        const { dx, dy } = optionOffset(i, options.length, RING_RADIUS);
        const active = o.id === highlightId;
        return (
          <div
            key={o.id}
            data-radial-option={o.id}
            className={
              "absolute -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded px-2 py-1 font-mono text-xs backdrop-blur " +
              (active
                ? "bg-amber-400/90 text-black"
                : "bg-black/70 text-white/90 ring-1 ring-white/20")
            }
            style={{ left: cx + dx, top: cy + dy }}
          >
            {o.label}
          </div>
        );
      })}
    </div>
  );
}
