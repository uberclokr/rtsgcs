"use client";
import { useEffect, useRef, useState } from "react";

// Cesium's web workers/assets are served from /cesium/ (copied by scripts/copy-cesium.mjs).
// Must be set before Cesium initializes. This module is only loaded client-side (ssr: false).
if (typeof window !== "undefined") {
  (window as unknown as { CESIUM_BASE_URL: string }).CESIUM_BASE_URL = "/cesium/";
}

import * as Cesium from "cesium";
import "cesium/Build/Cesium/Widgets/widgets.css";
import { computeAgl } from "@/lib/agl";
import { detectCrashes, type AglSample, type CrashState } from "@/lib/crash";
import { centroidLonLat, panKeyVector, PAN_KEYS } from "@/lib/camera";
import { applySelect, selectableSysids, type Selection } from "@/lib/selection";
import { glyphWorldLines } from "@/lib/glyphGeometry";
import { DEFAULT_DRONE_MAX_HEIGHT, dragToAgl, isHold } from "@/lib/spawn";
import type { Unit, UnitsState } from "@/lib/units";
import type { OrderStatusState, Waypoint } from "@/lib/orders";
import { actionVisualFor, type MoveTarget } from "@/lib/actionVisuals";
import {
  reconcileActionVisual,
  toActionCartesian,
  type ActionVisualHandle,
} from "@/components/actionVisualEntities";
import {
  classifyGesture,
  isHeldLongEnough,
  optionsForContext,
  optionAtRelease,
  type RadialContext,
  type RadialOption,
  type GesturePoint,
} from "@/lib/radialMenu";
import RadialMenu from "@/components/RadialMenu";

const TOKEN = process.env.NEXT_PUBLIC_CESIUM_ION_TOKEN;
const CYAN = Cesium.Color.fromCssColorString("#00ffcc");
const CHAIN_COLOR = Cesium.Color.fromCssColorString("#ffd400").withAlpha(0.9); // waypoint-chain gold
const RING_DRAG_THRESHOLD = 5; // px: smaller drag counts as a click, not a box

/** GCS-computed AGL beneath a unit, or null while its terrain tile hasn't streamed in yet. */
function sampleAgl(scene: Cesium.Scene, unit: Unit): number | null {
  const carto = Cesium.Cartographic.fromDegrees(unit.lon, unit.lat);
  const terrain = scene.globe.getHeight(carto);
  return terrain != null ? computeAgl(unit.msl_m, terrain) : null;
}

function aglLabel(unit: Unit, agl: number | null): string {
  return `UAV ${unit.sysid}\n${agl != null ? `${agl.toFixed(0)} m AGL` : "— AGL"}`;
}

let ringImage: HTMLCanvasElement | null = null;
function selectionRingImage(): HTMLCanvasElement {
  if (ringImage) return ringImage;
  const s = 44;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const ctx = c.getContext("2d")!;
  ctx.strokeStyle = "#ffd400";
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(s / 2, s / 2, s / 2 - 4, 0, Math.PI * 2);
  ctx.stroke();
  ringImage = c;
  return c;
}

function unitPosition(unit: Unit): Cesium.Cartesian3 {
  return Cesium.Cartesian3.fromDegrees(unit.lon, unit.lat, unit.msl_m);
}

// A vector with its component along `up` removed (i.e. projected onto the local horizontal plane),
// renormalized — used so WASD panning moves parallel to the ground regardless of camera pitch.
function horizontal(v: Cesium.Cartesian3, up: Cesium.Cartesian3): Cesium.Cartesian3 {
  const along = Cesium.Cartesian3.multiplyByScalar(up, Cesium.Cartesian3.dot(v, up), new Cesium.Cartesian3());
  const flat = Cesium.Cartesian3.subtract(v, along, new Cesium.Cartesian3());
  return Cesium.Cartesian3.normalize(flat, flat);
}

// World-space centre of the selected units (for follow-camera), or null if nothing selectable.
function selectionCentroidWC(units: UnitsState, selected: Selection): Cesium.Cartesian3 | null {
  const c = centroidLonLat(
    selected.map((id) => units[id]).filter(Boolean).map((u) => ({ lon: u.lon, lat: u.lat })),
  );
  return c ? Cesium.Cartesian3.fromDegrees(c.lon, c.lat) : null;
}

// A reasonable look-at range that keeps the current zoom feel when (re)framing on a point.
function framingRange(camera: Cesium.Camera): number {
  return Math.max(1200, camera.positionCartographic.height);
}

// A waypoint's absolute position: its relative alt over the terrain beneath it (falls back to the
// unit's MSL if that terrain tile hasn't streamed in yet).
function waypointPosition(scene: Cesium.Scene, wp: Waypoint, fallbackMsl: number): Cesium.Cartesian3 {
  const terrain = scene.globe.getHeight(Cesium.Cartographic.fromDegrees(wp.lon, wp.lat));
  return Cesium.Cartesian3.fromDegrees(wp.lon, wp.lat, (terrain ?? fallbackMsl) + wp.alt);
}

// Draw/update a unit's planned waypoint path: a polyline from the unit through its remaining chain,
// plus a dot at each waypoint. Reconciles in place (no per-frame entity churn) and clears when empty.
function reconcileChain(
  viewer: Cesium.Viewer,
  lines: Map<number, Cesium.Entity>,
  dots: Map<number, Cesium.Entity[]>,
  unit: Unit,
  chain: Waypoint[],
): void {
  const sysid = unit.sysid;
  if (chain.length === 0) {
    removeChain(viewer, lines, dots, sysid);
    return;
  }
  const wpPos = chain.map((wp) => waypointPosition(viewer.scene, wp, unit.msl_m));
  const positions = [unitPosition(unit), ...wpPos];

  let line = lines.get(sysid);
  if (!line) {
    line = viewer.entities.add({
      id: `chain-${sysid}`,
      polyline: { positions, width: 2, material: CHAIN_COLOR },
    });
    lines.set(sysid, line);
  } else if (line.polyline) {
    line.polyline.positions = new Cesium.ConstantProperty(positions);
  }

  const ds = dots.get(sysid) ?? [];
  while (ds.length < wpPos.length) {
    ds.push(
      viewer.entities.add({
        point: {
          pixelSize: 7,
          color: CHAIN_COLOR,
          outlineColor: Cesium.Color.BLACK,
          outlineWidth: 1,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
        },
      }),
    );
  }
  while (ds.length > wpPos.length) viewer.entities.remove(ds.pop()!);
  ds.forEach((d, i) => {
    d.position = wpPos[i] as unknown as Cesium.PositionProperty;
  });
  dots.set(sysid, ds);
}

function removeChain(
  viewer: Cesium.Viewer,
  lines: Map<number, Cesium.Entity>,
  dots: Map<number, Cesium.Entity[]>,
  sysid: number,
): void {
  const line = lines.get(sysid);
  if (line) {
    viewer.entities.remove(line);
    lines.delete(sysid);
  }
  const ds = dots.get(sysid);
  if (ds) {
    ds.forEach((d) => viewer.entities.remove(d));
    dots.delete(sysid);
  }
}

// Draw/update a unit's procedural 3-D glyph (ADR-0024): an attitude-oriented set of polylines (an
// X-frame + nose chevron for copters, a dart for fixed-wing). Reconciles in place — one polyline
// entity per glyph stroke, positions rebuilt each render from the unit's lon/lat/msl + attitude.
function reconcileGlyph(
  viewer: Cesium.Viewer,
  glyphs: Map<number, Cesium.Entity[]>,
  unit: Unit,
): void {
  const lines = glyphWorldLines({
    lon: unit.lon,
    lat: unit.lat,
    msl_m: unit.msl_m,
    vehicle_class: unit.vehicle_class,
    attitude: {
      roll_rad: unit.roll_rad,
      pitch_rad: unit.pitch_rad,
      yaw_rad: unit.yaw_rad,
      heading_deg: unit.heading_deg,
    },
  });
  const ents = glyphs.get(unit.sysid) ?? [];
  while (ents.length < lines.length) {
    ents.push(
      viewer.entities.add({
        polyline: {
          positions: lines[ents.length],
          width: 3,
          material: CYAN,
          arcType: Cesium.ArcType.NONE, // straight 3-D strokes, not draped on the ellipsoid
        },
      }),
    );
  }
  while (ents.length > lines.length) viewer.entities.remove(ents.pop()!);
  ents.forEach((e, i) => {
    if (e.polyline) e.polyline.positions = new Cesium.ConstantProperty(lines[i]);
  });
  glyphs.set(unit.sysid, ents);
}

function removeGlyph(
  viewer: Cesium.Viewer,
  glyphs: Map<number, Cesium.Entity[]>,
  sysid: number,
): void {
  const ents = glyphs.get(sysid);
  if (ents) {
    ents.forEach((e) => viewer.entities.remove(e));
    glyphs.delete(sysid);
  }
}

export default function CesiumViewer({
  units,
  selected,
  onSelect,
  orderStatus = {},
  moveTargets = {},
  onMoveRequest,
  onRadialAction,
  onCrash,
  cameraFocus,
  cameraGoto,
  followSelected = false,
  placingSpawn = false,
  onSpawnDrop,
  droneMaxHeight = DEFAULT_DRONE_MAX_HEIGHT,
  onCruiseAglDrag,
  pois = [],
}: {
  units: UnitsState;
  selected: Selection;
  onSelect: (sel: Selection) => void;
  orderStatus?: OrderStatusState;
  moveTargets?: Record<number, MoveTarget>; // Slice 15: frontend-remembered single-Move destinations
  onMoveRequest?: (lat: number, lon: number, shift?: boolean) => void;
  // Radial order menu (ADR-0020): the chosen option `id` (from lib/radialMenu) plus the picked
  // ground point and, when the gesture began over a unit, that unit's sysid. The page maps the id to
  // a command. null option = release-on-empty cancel (the page does nothing).
  onRadialAction?: (
    optionId: string,
    ctx: { lat: number; lon: number; terrainMslM: number; sysid: number | null },
  ) => void;
  onCrash?: (sysids: number[]) => void;
  cameraFocus?: { sysids: number[]; nonce: number };
  cameraGoto?: { lon: number; lat: number; nonce: number };
  followSelected?: boolean;
  placingSpawn?: boolean; // build-and-drop: a left-click drops the queued units, not a select
  // A plain tap drops on the ground; a hold-drag-up passes relAltM so units spawn in-flight (Slice 9).
  onSpawnDrop?: (lat: number, lon: number, terrainMslM: number, relAltM?: number) => void;
  droneMaxHeight?: number; // AGL ceiling the hold-drag altitude selector clamps to (Slice 9)
  // Cruise-altitude hold-drag (Slice 12): pressing a *selected* unit and dragging up reuses Slice 9's
  // drag→AGL idiom to set the selection's persistent cruise AGL (the page clamps/applies it).
  onCruiseAglDrag?: (agl: number) => void;
  pois?: { id: number; lon: number; lat: number }[]; // Focus / POI markers (radial menu, ADR-0020)
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const altSelRef = useRef<HTMLDivElement>(null); // hold-drag altitude selector readout (Slice 9)
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const pointsRef = useRef<Map<number, Cesium.Entity>>(new Map());
  const glyphsRef = useRef<Map<number, Cesium.Entity[]>>(new Map()); // per-unit attitude glyph strokes
  const ringsRef = useRef<Map<number, Cesium.Entity>>(new Map());
  const chainLinesRef = useRef<Map<number, Cesium.Entity>>(new Map()); // waypoint-path polylines
  const chainDotsRef = useRef<Map<number, Cesium.Entity[]>>(new Map()); // per-waypoint markers
  const actionVisualsRef = useRef<Map<number, ActionVisualHandle>>(new Map()); // Slice-15 markers+lines
  const crashStateRef = useRef<CrashState>({}); // per-unit terrain-crash tracks (ADR-0005)
  const poiRef = useRef<Map<number, Cesium.Entity>>(new Map()); // Focus / POI markers

  // Latest props for the once-registered input handlers to read.
  const unitsRef = useRef(units);
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  const onMoveRequestRef = useRef(onMoveRequest);
  const onRadialActionRef = useRef(onRadialAction);
  const onCrashRef = useRef(onCrash);
  const placingSpawnRef = useRef(placingSpawn);
  const onSpawnDropRef = useRef(onSpawnDrop);
  const droneMaxHeightRef = useRef(droneMaxHeight);
  const onCruiseAglDragRef = useRef(onCruiseAglDrag);
  const modsRef = useRef({ shift: false, ctrl: false });
  const panKeysRef = useRef<Set<string>>(new Set()); // held WASD/arrow pan keys
  const mouseRef = useRef<{ x: number; y: number } | null>(null); // cursor for edge-scroll
  const followRef = useRef(followSelected);

  // ── radial order menu (ADR-0020) ─────────────────────────────────────────
  // React state so the menu renders; a ref holds the live gesture for the once-registered handlers.
  const [menu, setMenu] = useState<{
    cx: number;
    cy: number;
    options: RadialOption[];
    highlightId: string | null;
  } | null>(null);
  const gestureRef = useRef<{
    down: GesturePoint;
    ctx: RadialContext;
    sysid: number | null;
    options: RadialOption[];
    shown: boolean;
  } | null>(null);

  // Keep refs current for the once-registered input handlers (updated post-render, not in render).
  useEffect(() => {
    unitsRef.current = units;
    selectedRef.current = selected;
    onSelectRef.current = onSelect;
    onMoveRequestRef.current = onMoveRequest;
    onRadialActionRef.current = onRadialAction;
    onCrashRef.current = onCrash;
    placingSpawnRef.current = placingSpawn;
    onSpawnDropRef.current = onSpawnDrop;
    droneMaxHeightRef.current = droneMaxHeight;
    onCruiseAglDragRef.current = onCruiseAglDrag;
    followRef.current = followSelected;
  });

  // ── create the viewer + input handlers once ───────────────────────────────
  useEffect(() => {
    if (!containerRef.current || viewerRef.current) return;
    if (TOKEN) Cesium.Ion.defaultAccessToken = TOKEN;
    const points = pointsRef.current;
    const rings = ringsRef.current;
    const chainLines = chainLinesRef.current;
    const chainDots = chainDotsRef.current;
    const actionVisuals = actionVisualsRef.current;

    const viewer = new Cesium.Viewer(containerRef.current, {
      terrain: Cesium.Terrain.fromWorldTerrain(),
      baseLayerPicker: false,
      timeline: false,
      animation: false,
      geocoder: false,
      homeButton: false,
      sceneModePicker: false,
      navigationHelpButton: false,
      fullscreenButton: false,
      selectionIndicator: false,
    });
    viewerRef.current = viewer;
    (window as unknown as { __viewer?: Cesium.Viewer; Cesium?: typeof Cesium }).__viewer = viewer;
    (window as unknown as { Cesium?: typeof Cesium }).Cesium = Cesium;

    const scene = viewer.scene;
    scene.globe.depthTestAgainstTerrain = true;
    viewer.camera.setView({
      destination: Cesium.Cartesian3.fromDegrees(-124.0535, 44.6368, 2500),
      orientation: { heading: 0, pitch: Cesium.Math.toRadians(-45), roll: 0 },
    });

    // Free left-drag for box-select; keep zoom/rotate/tilt on wheel/middle.
    const c = scene.screenSpaceCameraController;
    c.zoomEventTypes = [Cesium.CameraEventType.WHEEL, Cesium.CameraEventType.PINCH];
    c.rotateEventTypes = [
      { eventType: Cesium.CameraEventType.MIDDLE_DRAG, modifier: Cesium.KeyboardEventModifier.SHIFT },
    ];
    c.tiltEventTypes = [Cesium.CameraEventType.MIDDLE_DRAG];
    c.translateEventTypes = [];
    c.lookEventTypes = [];

    // Box-select state
    let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
    const drawBox = () => {
      const el = boxRef.current;
      if (!el) return;
      if (!box) {
        el.style.display = "none";
        return;
      }
      const minX = Math.min(box.x0, box.x1),
        minY = Math.min(box.y0, box.y1);
      el.style.display = "block";
      el.style.left = `${minX}px`;
      el.style.top = `${minY}px`;
      el.style.width = `${Math.abs(box.x1 - box.x0)}px`;
      el.style.height = `${Math.abs(box.y1 - box.y0)}px`;
    };

    // Hold-drag in-flight spawn (Slice 9, ADR-0016): in spawn mode, pressing and dragging *up* raises
    // an altitude selector clamped to DRONE_MAX_HEIGHT; release drops the queued units at that AGL,
    // armed and holding. A plain tap (no/small drag) keeps the ground/disarmed drop. The selector is
    // an absolutely-positioned readout anchored at the drop point.
    let spawnDrag: {
      x0: number;
      y0: number;
      lat: number;
      lon: number;
      terrainMslM: number;
      agl: number;
    } | null = null;
    let spawnDragLastY = 0;
    // Cruise-altitude hold-drag (Slice 12): pressing a *selected* unit (not in spawn mode) and
    // dragging up reuses Slice 9's drag→AGL idiom to set the selection's persistent cruise AGL. A
    // small movement stays a plain select; an upward hold raises the same altitude readout.
    let cruiseDrag: { x0: number; y0: number; agl: number } | null = null;
    let cruiseDragLastY = 0;
    const drawAltSel = () => {
      const el = altSelRef.current;
      if (!el) return;
      if (spawnDrag && isHold(spawnDrag.y0 - spawnDragLastY)) {
        el.style.display = "block";
        el.style.left = `${spawnDrag.x0}px`;
        el.style.top = `${spawnDragLastY}px`;
        el.textContent = `▲ ${Math.round(spawnDrag.agl)} m AGL`;
        return;
      }
      if (cruiseDrag && isHold(cruiseDrag.y0 - cruiseDragLastY)) {
        el.style.display = "block";
        el.style.left = `${cruiseDrag.x0}px`;
        el.style.top = `${cruiseDragLastY}px`;
        el.textContent = `▲ cruise ${Math.round(cruiseDrag.agl)} m AGL`;
        return;
      }
      el.style.display = "none";
    };
    // pickGround (defined once for the right-click gesture below) samples lon/lat/terrain-MSL under a
    // pixel — the spawn hold-drag reuses it so the AGL maps to a real terrain seed (ADR-0015).

    const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      box = { x0: e.position.x, y0: e.position.y, x1: e.position.x, y1: e.position.y };
      if (placingSpawnRef.current) {
        const g = pickGround(e.position);
        if (g) {
          spawnDrag = { x0: e.position.x, y0: e.position.y, ...g, agl: 0 };
          spawnDragLastY = e.position.y;
        }
      } else if (selectedRef.current.length > 0) {
        // Cruise hold-drag (Slice 12): a press that lands on a currently-selected unit can drag up to
        // set the selection's cruise AGL. A plain click on it (no hold) still falls through to select.
        const hit = scene.pick(e.position);
        const id: string | undefined = Cesium.defined(hit) ? hit.id?.id : undefined;
        const sysid = id?.startsWith("unit-") ? parseInt(id.split("-")[1], 10) : null;
        if (sysid != null && selectedRef.current.includes(sysid)) {
          cruiseDrag = { x0: e.position.x, y0: e.position.y, agl: 0 };
          cruiseDragLastY = e.position.y;
        }
      }
      drawBox();
    }, Cesium.ScreenSpaceEventType.LEFT_DOWN);

    handler.setInputAction((m: { endPosition: Cesium.Cartesian2 }) => {
      if (spawnDrag) {
        // In spawn mode, an upward drag drives the altitude selector instead of a box-select.
        spawnDragLastY = m.endPosition.y;
        const dragUp = spawnDrag.y0 - m.endPosition.y;
        spawnDrag.agl = isHold(dragUp) ? dragToAgl(dragUp, droneMaxHeightRef.current) : 0;
        if (isHold(dragUp)) {
          box = null; // a hold suppresses the box-select
          drawBox();
        }
        drawAltSel();
        return;
      }
      if (cruiseDrag) {
        // Dragging up off a selected unit raises the cruise-AGL readout (same idiom as spawn). A hold
        // suppresses the box-select so the gesture reads as an altitude edit, not a marquee.
        cruiseDragLastY = m.endPosition.y;
        const dragUp = cruiseDrag.y0 - m.endPosition.y;
        cruiseDrag.agl = isHold(dragUp) ? dragToAgl(dragUp, droneMaxHeightRef.current) : 0;
        if (isHold(dragUp)) {
          box = null;
          drawBox();
        }
        drawAltSel();
        return;
      }
      if (box) {
        box.x1 = m.endPosition.x;
        box.y1 = m.endPosition.y;
        drawBox();
      }
    }, Cesium.ScreenSpaceEventType.MOUSE_MOVE);

    handler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      // Resolve a spawn hold-drag first: a release after dragging up past the hold threshold drops
      // the queued units in-flight at the chosen AGL (armed, holding). Below the threshold it's a
      // tap, which falls through to the ground drop below.
      if (spawnDrag) {
        const drag = spawnDrag;
        spawnDrag = null;
        drawAltSel();
        const dragUp = drag.y0 - e.position.y;
        if (isHold(dragUp)) {
          box = null;
          drawBox();
          onSpawnDropRef.current?.(
            drag.lat,
            drag.lon,
            drag.terrainMslM,
            dragToAgl(dragUp, droneMaxHeightRef.current),
          );
          return;
        }
      }
      // Cruise hold-drag (Slice 12): a release after dragging up past the hold threshold commits the
      // selection's cruise AGL. A tap (below the threshold) falls through to the normal select below.
      if (cruiseDrag) {
        const drag = cruiseDrag;
        cruiseDrag = null;
        drawAltSel();
        const dragUp = drag.y0 - e.position.y;
        if (isHold(dragUp)) {
          box = null;
          drawBox();
          onCruiseAglDragRef.current?.(dragToAgl(dragUp, droneMaxHeightRef.current));
          return;
        }
      }
      if (!box) return;
      const minX = Math.min(box.x0, box.x1),
        maxX = Math.max(box.x0, box.x1),
        minY = Math.min(box.y0, box.y1),
        maxY = Math.max(box.y0, box.y1);
      const isClick =
        maxX - minX < RING_DRAG_THRESHOLD && maxY - minY < RING_DRAG_THRESHOLD;
      // Build-and-drop (ADR-0016): in spawn-placement mode a tap drops the queued units at the
      // picked ground point, seeded with the Cesium terrain height there (ADR-0015) — disarmed, on
      // the ground. A drag still box-selects, so the camera/selection stays usable mid-placement.
      if (placingSpawnRef.current && isClick) {
        const ray = viewer.camera.getPickRay(e.position);
        const ground = ray && scene.globe.pick(ray, scene);
        box = null;
        drawBox();
        if (!ground) return;
        const carto = Cesium.Cartographic.fromCartesian(ground);
        const terrain = scene.globe.getHeight(carto) ?? carto.height;
        onSpawnDropRef.current?.(
          Cesium.Math.toDegrees(carto.latitude),
          Cesium.Math.toDegrees(carto.longitude),
          terrain,
        );
        return;
      }
      let picked: number[] = [];
      if (isClick) {
        const hit = scene.pick(e.position);
        const id: string | undefined = Cesium.defined(hit) ? hit.id?.id : undefined;
        if (id?.startsWith("unit-")) picked = [parseInt(id.split("-")[1], 10)];
      } else {
        for (const unit of Object.values(unitsRef.current)) {
          const sp = Cesium.SceneTransforms.worldToWindowCoordinates(scene, unitPosition(unit));
          if (sp && sp.x >= minX && sp.x <= maxX && sp.y >= minY && sp.y <= maxY)
            picked.push(unit.sysid);
        }
      }
      // only commandable units are command-selectable
      const sel = new Set(selectableSysids(unitsRef.current));
      picked = picked.filter((id) => sel.has(id));
      onSelectRef.current(applySelect(selectedRef.current, picked, modsRef.current));
      box = null;
      drawBox();
    }, Cesium.ScreenSpaceEventType.LEFT_UP);

    // Right-click idiom (ADR-0020): a TAP issues a Go-to (Move) at the selection's cruise altitude;
    // a HOLD raises the radial order menu, whose option is chosen on RELEASE (release on the
    // centre/empty cancels). Shift+right-click stays the immediate waypoint-chain append (Slice 5).
    // RIGHT_DOWN/RIGHT_UP drive the gesture; the show-on-hold is checked off a timer + MOUSE_MOVE.
    // Cesium dispatches SHIFT-modified right-clicks as separate input actions, so the chain append is
    // registered explicitly on RIGHT_CLICK+SHIFT and never collides with the gesture machine.

    // Resolve the ground point under a pixel (lon/lat/terrain-MSL), or null if it missed the globe.
    const pickGround = (pos: Cesium.Cartesian2) => {
      const ray = viewer.camera.getPickRay(pos);
      const ground = ray && scene.globe.pick(ray, scene);
      if (!ground) return null;
      const carto = Cesium.Cartographic.fromCartesian(ground);
      return {
        lat: Cesium.Math.toDegrees(carto.latitude),
        lon: Cesium.Math.toDegrees(carto.longitude),
        terrainMslM: scene.globe.getHeight(carto) ?? carto.height,
      };
    };
    // What is under the cursor: a unit entity (-> "entity" context) or empty terrain.
    const pickContext = (pos: Cesium.Cartesian2): { ctx: RadialContext; sysid: number | null } => {
      const hit = scene.pick(pos);
      const id: string | undefined = Cesium.defined(hit) ? hit.id?.id : undefined;
      if (id?.startsWith("unit-")) return { ctx: "entity", sysid: parseInt(id.split("-")[1], 10) };
      return { ctx: "empty", sysid: null };
    };

    handler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      const { ctx, sysid } = pickContext(e.position);
      gestureRef.current = {
        down: { x: e.position.x, y: e.position.y, t: performance.now() },
        ctx,
        sysid,
        options: optionsForContext(ctx),
        shown: false,
      };
      setMenu(null);
    }, Cesium.ScreenSpaceEventType.RIGHT_DOWN);

    // While the button is held, raise the menu once the hold threshold passes, and highlight the
    // option the cursor currently points at (the one that would be chosen on release).
    const onRightHoldMove = () => {
      const g = gestureRef.current;
      const m = mouseRef.current;
      if (!g || !m) return;
      const canvasRect = scene.canvas.getBoundingClientRect();
      const cx = g.down.x;
      const cy = g.down.y;
      // mouseRef is in page coords; convert the down point (canvas coords) to page coords for the menu.
      const pageCx = canvasRect.left + cx;
      const pageCy = canvasRect.top + cy;
      if (!g.shown && isHeldLongEnough(g.down.t, performance.now())) g.shown = true;
      if (!g.shown) return;
      const dx = m.x - pageCx;
      const dy = m.y - pageCy;
      const hl = optionAtRelease(g.options, dx, dy)?.id ?? null;
      setMenu({ cx: pageCx, cy: pageCy, options: g.options, highlightId: hl });
    };
    // Poll the hold (a press that never moves still needs to raise the menu).
    const holdTimer = window.setInterval(onRightHoldMove, 60);

    handler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      const g = gestureRef.current;
      gestureRef.current = null;
      setMenu(null);
      if (!g) return;
      const up: GesturePoint = { x: e.position.x, y: e.position.y, t: performance.now() };
      const ground = pickGround(new Cesium.Cartesian2(g.down.x, g.down.y));
      const kind = classifyGesture(g.down, up);
      if (kind === "tap") {
        // Tap = Go-to (Move) at the selection's cruise altitude. Same page hook as before.
        if (ground) onMoveRequestRef.current?.(ground.lat, ground.lon, false);
        return;
      }
      // Hold: resolve the option under the release point relative to the menu centre (the down
      // point). Release on the centre/empty cancels (optionAtRelease -> null).
      const dx = up.x - g.down.x;
      const dy = up.y - g.down.y;
      const chosen = optionAtRelease(g.options, dx, dy);
      if (chosen && ground) {
        onRadialActionRef.current?.(chosen.id, { ...ground, sysid: g.sysid });
      }
    }, Cesium.ScreenSpaceEventType.RIGHT_UP);

    // Shift+right-click: immediate waypoint-chain append (Slice 5) — bypasses the menu entirely.
    handler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      gestureRef.current = null; // a RIGHT_DOWN fired first; cancel its gesture so no menu lingers
      setMenu(null);
      const ground = pickGround(e.position);
      if (ground) onMoveRequestRef.current?.(ground.lat, ground.lon, true);
    }, Cesium.ScreenSpaceEventType.RIGHT_CLICK, Cesium.KeyboardEventModifier.SHIFT);

    // Modifier + shortcut keys; WASD/arrows feed the pan loop (held-key set).
    const onKeyDown = (ev: KeyboardEvent) => {
      modsRef.current = { shift: ev.shiftKey, ctrl: ev.ctrlKey || ev.metaKey };
      const k = ev.key.toLowerCase();
      if (PAN_KEYS.has(k) && !ev.ctrlKey && !ev.metaKey) {
        panKeysRef.current.add(k);
        if (k.startsWith("arrow")) ev.preventDefault(); // arrows otherwise scroll the page
      }
      if ((ev.ctrlKey || ev.metaKey) && k === "a") {
        ev.preventDefault();
        onSelectRef.current(selectableSysids(unitsRef.current));
      } else if (ev.key === "Escape") {
        onSelectRef.current([]);
      }
    };
    const onKeyUp = (ev: KeyboardEvent) => {
      modsRef.current = { shift: ev.shiftKey, ctrl: ev.ctrlKey || ev.metaKey };
      panKeysRef.current.delete(ev.key.toLowerCase());
    };
    const onMouseMove = (ev: MouseEvent) => {
      mouseRef.current = { x: ev.clientX, y: ev.clientY };
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("mousemove", onMouseMove);

    // ── RTS pan + follow loop: runs every render frame (Slice 6) ──────────────
    // dt comes from wall-clock time, not the Cesium clock (which is static when not animating).
    const EDGE_PX = 16; // cursor this close to a viewport edge edge-scrolls
    let prevFollowCentroid: Cesium.Cartesian3 | null = null;
    let lastFollow = false;
    let prevMs = 0;
    const onPreRender = () => {
      const now = performance.now();
      const dt = prevMs ? Math.min(0.1, (now - prevMs) / 1000) : 0;
      prevMs = now;
      panAndFollow(dt);
    };

    const panAndFollow = (dt: number) => {
      if (dt <= 0) return;
      const camera = viewer.camera;
      // Manual pan: keyboard + edge-scroll, in the ground-horizontal plane, scaled by altitude.
      const v = panKeyVector(panKeysRef.current);
      const m = mouseRef.current;
      const size = { w: window.innerWidth, h: window.innerHeight };
      if (m) {
        if (m.x <= EDGE_PX) v.x -= 1;
        else if (m.x >= size.w - EDGE_PX) v.x += 1;
        if (m.y <= EDGE_PX) v.y += 1;
        else if (m.y >= size.h - EDGE_PX) v.y -= 1;
      }
      if (v.x !== 0 || v.y !== 0) {
        const height = camera.positionCartographic.height;
        const speed = Math.max(50, height) * 0.6 * dt;
        const up = Cesium.Cartesian3.normalize(camera.positionWC, new Cesium.Cartesian3());
        const right = horizontal(camera.right, up);
        const fwd = horizontal(camera.direction, up);
        const move = new Cesium.Cartesian3();
        Cesium.Cartesian3.add(
          Cesium.Cartesian3.multiplyByScalar(right, v.x * speed, new Cesium.Cartesian3()),
          Cesium.Cartesian3.multiplyByScalar(fwd, v.y * speed, new Cesium.Cartesian3()),
          move,
        );
        camera.position = Cesium.Cartesian3.add(camera.position, move, camera.position);
      }

      // Follow-selected: ride the camera along with the selection's centre as it moves.
      const following = followRef.current;
      const centroid = selectionCentroidWC(unitsRef.current, selectedRef.current);
      if (following && centroid) {
        if (!lastFollow) {
          // just enabled: snap-frame the selection
          camera.flyToBoundingSphere(new Cesium.BoundingSphere(centroid, 400), {
            duration: 0.5,
            offset: new Cesium.HeadingPitchRange(camera.heading, camera.pitch, framingRange(camera)),
          });
        } else if (prevFollowCentroid) {
          const delta = Cesium.Cartesian3.subtract(centroid, prevFollowCentroid, new Cesium.Cartesian3());
          camera.position = Cesium.Cartesian3.add(camera.position, delta, camera.position);
        }
        prevFollowCentroid = centroid;
      } else {
        prevFollowCentroid = null;
      }
      lastFollow = following && !!centroid;
    };
    viewer.scene.preRender.addEventListener(onPreRender);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("mousemove", onMouseMove);
      viewer.scene.preRender.removeEventListener(onPreRender);
      window.clearInterval(holdTimer);
      handler.destroy();
      viewer.destroy();
      viewerRef.current = null;
      points.clear();
      glyphsRef.current.clear();
      rings.clear();
      chainLines.clear();
      chainDots.clear();
      actionVisuals.clear();
    };
  }, []);

  // ── render units + selection on every units/selected change ───────────────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const points = pointsRef.current;
    const rings = ringsRef.current;
    const selectedSet = new Set(selected);
    const aglSamples: AglSample[] = []; // fed to terrain-crash detection after the render loop

    // upsert unit points
    for (const unit of Object.values(units)) {
      const position = unitPosition(unit);
      const agl = sampleAgl(viewer.scene, unit);
      if (agl != null) aglSamples.push({ sysid: unit.sysid, agl, isSim: unit.is_sim });
      // Status line: the active order verb (rtl/land/loiter/move/launch) takes precedence over the
      // bare lifecycle, so a Slice-4 verb is visible on the unit; nothing extra for an idle unit.
      const st = orderStatus[unit.sysid];
      const statusLine = st?.order ?? (st && st.lifecycle !== "grounded" ? st.lifecycle : null);
      const labelText = statusLine ? `${aglLabel(unit, agl)}\n${statusLine}` : aglLabel(unit, agl);
      let entity = points.get(unit.sysid);
      if (!entity) {
        entity = viewer.entities.add({
          id: `unit-${unit.sysid}`,
          position,
          // A small centre dot anchors the label and stays the click-pick target; the attitude glyph
          // (reconcileGlyph) is the unit's main visual now (ADR-0024).
          point: {
            pixelSize: 7,
            color: CYAN,
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: labelText,
            font: "12px monospace",
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString("rgba(0,0,0,0.6)"),
            pixelOffset: new Cesium.Cartesian2(0, -28),
            style: Cesium.LabelStyle.FILL,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        });
        points.set(unit.sysid, entity);
      } else {
        entity.position = position as unknown as Cesium.PositionProperty;
        if (entity.label) entity.label.text = new Cesium.ConstantProperty(labelText);
      }

      // selection ring
      const ring = rings.get(unit.sysid);
      if (selectedSet.has(unit.sysid)) {
        if (!ring) {
          rings.set(
            unit.sysid,
            viewer.entities.add({
              id: `ring-${unit.sysid}`,
              position,
              billboard: {
                image: selectionRingImage(),
                disableDepthTestDistance: Number.POSITIVE_INFINITY,
              },
            }),
          );
        } else {
          ring.position = position as unknown as Cesium.PositionProperty;
        }
      } else if (ring) {
        viewer.entities.remove(ring);
        rings.delete(unit.sysid);
      }

      // attitude glyph (Slice 14, ADR-0024): the 3-D X-frame/dart oriented by roll/pitch/yaw
      reconcileGlyph(viewer, glyphsRef.current, unit);

      // waypoint-chain path (Slice 5): backend-authoritative remaining chain for this unit
      reconcileChain(
        viewer,
        chainLinesRef.current,
        chainDotsRef.current,
        unit,
        orderStatus[unit.sysid]?.chain ?? [],
      );

      // action visuals (Slice 15): animated destination marker + path line, derived purely from the
      // unit's order/position + chain (+ remembered single-Move target). Clears when the order does.
      const av = actionVisualFor(
        { lat: unit.lat, lon: unit.lon, alt: unit.relative_alt_m },
        orderStatus[unit.sysid],
        moveTargets[unit.sysid],
      );
      reconcileActionVisual(
        viewer,
        actionVisualsRef.current,
        unit.sysid,
        av ? toActionCartesian(viewer.scene, av.destination, unit.msl_m) : null,
        av ? av.path.map((p) => (p === av.path[0]
          ? unitPosition(unit) // first vertex is the unit's own world position (its msl)
          : toActionCartesian(viewer.scene, p, unit.msl_m))) : null,
      );
    }

    // remove entities + rings + chains for units that have gone stale (no longer in the map)
    for (const [sysid, entity] of points) {
      if (!(sysid in units)) {
        viewer.entities.remove(entity);
        points.delete(sysid);
        const ring = rings.get(sysid);
        if (ring) {
          viewer.entities.remove(ring);
          rings.delete(sysid);
        }
        removeGlyph(viewer, glyphsRef.current, sysid);
        removeChain(viewer, chainLinesRef.current, chainDotsRef.current, sysid);
        reconcileActionVisual(viewer, actionVisualsRef.current, sysid, null, null);
      }
    }

    // Terrain-crash safety (ADR-0005): a sim unit that has cleared the surface and then sunk below
    // it flew into terrain SITL can't see — force-disarm it. detectCrashes is sim-gated and one-shot.
    const { state, crashed } = detectCrashes(crashStateRef.current, aglSamples);
    crashStateRef.current = state;
    if (crashed.length > 0) onCrashRef.current?.(crashed);
  }, [units, selected, orderStatus, moveTargets]);

  // ── fly the camera to a control group on double-tap recall (Slice 4) ──────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !cameraFocus || cameraFocus.nonce === 0) return;
    const pts = cameraFocus.sysids
      .map((id) => unitsRef.current[id])
      .filter(Boolean)
      .map((u) => unitPosition(u));
    if (!pts.length) return;
    const sphere = Cesium.BoundingSphere.fromPoints(pts);
    viewer.camera.flyToBoundingSphere(sphere, {
      duration: 0.8,
      offset: new Cesium.HeadingPitchRange(0, -0.6, Math.max(1500, sphere.radius * 4)),
    });
  }, [cameraFocus]);

  // ── fly the main camera to a minimap-clicked location (Slice 6) ───────────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !cameraGoto || cameraGoto.nonce === 0) return;
    const camera = viewer.camera;
    const ground = viewer.scene.globe.getHeight(
      Cesium.Cartographic.fromDegrees(cameraGoto.lon, cameraGoto.lat),
    );
    const center = Cesium.Cartesian3.fromDegrees(cameraGoto.lon, cameraGoto.lat, ground ?? 0);
    // Centre on the clicked point, preserving the current heading/pitch/zoom feel.
    camera.flyToBoundingSphere(new Cesium.BoundingSphere(center, 400), {
      duration: 0.6,
      offset: new Cesium.HeadingPitchRange(camera.heading, camera.pitch, framingRange(camera)),
    });
  }, [cameraGoto]);

  // ── Focus / POI markers (radial menu, ADR-0020): persistent ground points, no aircraft ─────
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const markers = poiRef.current;
    const live = new Set(pois.map((p) => p.id));
    for (const p of pois) {
      if (markers.has(p.id)) continue;
      const ground = viewer.scene.globe.getHeight(Cesium.Cartographic.fromDegrees(p.lon, p.lat)) ?? 0;
      markers.set(
        p.id,
        viewer.entities.add({
          id: `poi-${p.id}`,
          position: Cesium.Cartesian3.fromDegrees(p.lon, p.lat, ground),
          point: {
            pixelSize: 10,
            color: Cesium.Color.fromCssColorString("#ff5fd0"),
            outlineColor: Cesium.Color.BLACK,
            outlineWidth: 2,
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
          label: {
            text: "POI",
            font: "11px monospace",
            fillColor: Cesium.Color.WHITE,
            showBackground: true,
            backgroundColor: Cesium.Color.fromCssColorString("rgba(0,0,0,0.6)"),
            pixelOffset: new Cesium.Cartesian2(0, -20),
            disableDepthTestDistance: Number.POSITIVE_INFINITY,
          },
        }),
      );
    }
    for (const [id, ent] of markers) {
      if (!live.has(id)) {
        viewer.entities.remove(ent);
        markers.delete(id);
      }
    }
  }, [pois]);

  return (
    <div ref={containerRef} className="h-screen w-screen">
      <div
        ref={boxRef}
        className="pointer-events-none absolute z-20 border border-cyan-300 bg-cyan-300/10"
        style={{ display: "none" }}
      />
      {/* Hold-drag in-flight spawn altitude selector readout (Slice 9, ADR-0016). */}
      <div
        ref={altSelRef}
        className="pointer-events-none absolute z-30 -translate-x-1/2 -translate-y-full whitespace-nowrap rounded bg-amber-500/90 px-2 py-0.5 font-mono text-xs font-bold text-black"
        style={{ display: "none" }}
      />
      {menu && (
        <RadialMenu cx={menu.cx} cy={menu.cy} options={menu.options} highlightId={menu.highlightId} />
      )}
    </div>
  );
}
