// Cesium mount point for Slice-15 action visuals: an animated destination marker plus the
// multi-segment path line to it. Kept out of CesiumViewer.tsx so that file's diff is one small
// reconcile call (eases merge with sibling slices 13/14, which also touch CesiumViewer). The *what*
// to draw is computed by the pure lib/actionVisuals; this is only the *how* (Cesium entities).

import * as Cesium from "cesium";
import type { GeoPoint } from "@/lib/actionVisuals";

// On-theme styling: a calm cyan that matches the unit glyphs / HUD, distinct from the gold of the
// raw waypoint dots so the destination reads as "the goal" rather than "a waypoint".
const MOVE_COLOR = Cesium.Color.fromCssColorString("#00ffcc");
const PULSE_MS = 700; // subtle appear animation: scale/opacity ease-in over this window, once.

/** Per-unit handles for the destination marker + path polyline, reconciled in place. */
export interface ActionVisualHandle {
  marker: Cesium.Entity;
  line: Cesium.Entity;
  bornMs: number; // performance.now() when this marker first appeared, for the appear pulse
}

function toCartesian(scene: Cesium.Scene, p: GeoPoint, fallbackMsl: number): Cesium.Cartesian3 {
  const terrain = scene.globe.getHeight(Cesium.Cartographic.fromDegrees(p.lon, p.lat));
  return Cesium.Cartesian3.fromDegrees(p.lon, p.lat, (terrain ?? fallbackMsl) + p.alt);
}

/** Eased 0→1 over PULSE_MS since birth, then held at 1 (the marker settles, it does not throb). */
function appearProgress(bornMs: number): number {
  const t = Math.min(1, Math.max(0, (performance.now() - bornMs) / PULSE_MS));
  return 1 - (1 - t) * (1 - t); // ease-out quad
}

/**
 * Create the destination marker + path line for one unit. The marker scales up and fades in once on
 * appearance via CallbackProperties keyed off `bornMs`; styling stays unobtrusive (thin line, modest
 * marker, translucent fill).
 */
function createHandle(
  viewer: Cesium.Viewer,
  sysid: number,
  destination: Cesium.Cartesian3,
  path: Cesium.Cartesian3[],
): ActionVisualHandle {
  const handle: ActionVisualHandle = { marker: null!, line: null!, bornMs: performance.now() };

  handle.line = viewer.entities.add({
    id: `action-line-${sysid}`,
    polyline: {
      positions: path,
      width: 1.5,
      material: new Cesium.PolylineDashMaterialProperty({
        color: MOVE_COLOR.withAlpha(0.55),
        dashLength: 14,
      }),
    },
  });

  handle.marker = viewer.entities.add({
    id: `action-marker-${sysid}`,
    position: destination,
    point: {
      pixelSize: new Cesium.CallbackProperty(() => 10 + 8 * appearProgress(handle.bornMs), false),
      color: new Cesium.CallbackProperty(
        () => MOVE_COLOR.withAlpha(0.85 * appearProgress(handle.bornMs)),
        false,
      ),
      outlineColor: Cesium.Color.WHITE.withAlpha(0.8),
      outlineWidth: 1.5,
      disableDepthTestDistance: Number.POSITIVE_INFINITY,
    },
  });
  return handle;
}

/**
 * Reconcile one unit's action visuals in place: create/update the marker + path line, or remove them
 * when `path`/`destination` is null (order complete or overridden). The marker only re-animates when
 * the destination actually moves, so a steady chain doesn't pulse every frame.
 */
export function reconcileActionVisual(
  viewer: Cesium.Viewer,
  handles: Map<number, ActionVisualHandle>,
  sysid: number,
  destination: Cesium.Cartesian3 | null,
  path: Cesium.Cartesian3[] | null,
): void {
  const existing = handles.get(sysid);
  if (!destination || !path) {
    if (existing) {
      viewer.entities.remove(existing.marker);
      viewer.entities.remove(existing.line);
      handles.delete(sysid);
    }
    return;
  }

  if (!existing) {
    handles.set(sysid, createHandle(viewer, sysid, destination, path));
    return;
  }

  // Update path every reconcile (the unit moves, so the first vertex tracks it).
  if (existing.line.polyline) {
    existing.line.polyline.positions = new Cesium.ConstantProperty(path);
  }
  const prev = existing.marker.position?.getValue(Cesium.JulianDate.now());
  if (!prev || !Cesium.Cartesian3.equalsEpsilon(prev, destination, 1e-6, 0.5)) {
    // destination genuinely changed → re-arm the appear pulse
    existing.bornMs = performance.now();
    existing.marker.position = destination as unknown as Cesium.PositionProperty;
  }
}

export { toCartesian as toActionCartesian };
