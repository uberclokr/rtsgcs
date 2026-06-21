"use client";
import { useEffect, useRef } from "react";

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
  onCrash,
  cameraFocus,
  cameraGoto,
  followSelected = false,
  placingSpawn = false,
  onSpawnDrop,
  droneMaxHeight = DEFAULT_DRONE_MAX_HEIGHT,
}: {
  units: UnitsState;
  selected: Selection;
  onSelect: (sel: Selection) => void;
  orderStatus?: OrderStatusState;
  moveTargets?: Record<number, MoveTarget>; // Slice 15: frontend-remembered single-Move destinations
  onMoveRequest?: (lat: number, lon: number, shift?: boolean) => void;
  onCrash?: (sysids: number[]) => void;
  cameraFocus?: { sysids: number[]; nonce: number };
  cameraGoto?: { lon: number; lat: number; nonce: number };
  followSelected?: boolean;
  placingSpawn?: boolean; // build-and-drop: a left-click drops the queued units, not a select
  // A plain tap drops on the ground; a hold-drag-up passes relAltM so units spawn in-flight (Slice 9).
  onSpawnDrop?: (lat: number, lon: number, terrainMslM: number, relAltM?: number) => void;
  droneMaxHeight?: number; // AGL ceiling the hold-drag altitude selector clamps to (Slice 9)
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

  // Latest props for the once-registered input handlers to read.
  const unitsRef = useRef(units);
  const selectedRef = useRef(selected);
  const onSelectRef = useRef(onSelect);
  const onMoveRequestRef = useRef(onMoveRequest);
  const onCrashRef = useRef(onCrash);
  const placingSpawnRef = useRef(placingSpawn);
  const onSpawnDropRef = useRef(onSpawnDrop);
  const droneMaxHeightRef = useRef(droneMaxHeight);
  const modsRef = useRef({ shift: false, ctrl: false });
  const panKeysRef = useRef<Set<string>>(new Set()); // held WASD/arrow pan keys
  const mouseRef = useRef<{ x: number; y: number } | null>(null); // cursor for edge-scroll
  const followRef = useRef(followSelected);

  // Keep refs current for the once-registered input handlers (updated post-render, not in render).
  useEffect(() => {
    unitsRef.current = units;
    selectedRef.current = selected;
    onSelectRef.current = onSelect;
    onMoveRequestRef.current = onMoveRequest;
    onCrashRef.current = onCrash;
    placingSpawnRef.current = placingSpawn;
    onSpawnDropRef.current = onSpawnDrop;
    droneMaxHeightRef.current = droneMaxHeight;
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
      terrain: number;
      agl: number;
    } | null = null;
    let spawnDragLastY = 0;
    const drawAltSel = () => {
      const el = altSelRef.current;
      if (!el) return;
      if (!spawnDrag || !isHold(spawnDrag.y0 - spawnDragLastY)) {
        el.style.display = "none";
        return;
      }
      el.style.display = "block";
      el.style.left = `${spawnDrag.x0}px`;
      el.style.top = `${spawnDragLastY}px`;
      el.textContent = `▲ ${Math.round(spawnDrag.agl)} m AGL`;
    };
    // Sample the ground at the press point so the AGL maps to a real terrain seed.
    const pickGround = (pos: Cesium.Cartesian2) => {
      const ray = viewer.camera.getPickRay(pos);
      const ground = ray && scene.globe.pick(ray, scene);
      if (!ground) return null;
      const carto = Cesium.Cartographic.fromCartesian(ground);
      return {
        lat: Cesium.Math.toDegrees(carto.latitude),
        lon: Cesium.Math.toDegrees(carto.longitude),
        terrain: scene.globe.getHeight(carto) ?? carto.height,
      };
    };

    const handler = new Cesium.ScreenSpaceEventHandler(scene.canvas);
    handler.setInputAction((e: { position: Cesium.Cartesian2 }) => {
      box = { x0: e.position.x, y0: e.position.y, x1: e.position.x, y1: e.position.y };
      if (placingSpawnRef.current) {
        const g = pickGround(e.position);
        if (g) {
          spawnDrag = { x0: e.position.x, y0: e.position.y, ...g, agl: 0 };
          spawnDragLastY = e.position.y;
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
            drag.terrain,
            dragToAgl(dragUp, droneMaxHeightRef.current),
          );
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

    // Right-click a destination -> Move request; Shift+right-click -> append to the waypoint chain
    // (Slice 5). The page decides move-vs-launch-prompt and move-vs-chain. Cesium dispatches a
    // SHIFT-modified right-click as a *separate* input action, so both are registered explicitly —
    // reading a held-key flag in the plain handler would never see the shift case.
    const onRightClick = (shift: boolean) => (e: { position: Cesium.Cartesian2 }) => {
      const ray = viewer.camera.getPickRay(e.position);
      const ground = ray && scene.globe.pick(ray, scene);
      if (!ground) return;
      const carto = Cesium.Cartographic.fromCartesian(ground);
      onMoveRequestRef.current?.(
        Cesium.Math.toDegrees(carto.latitude),
        Cesium.Math.toDegrees(carto.longitude),
        shift,
      );
    };
    handler.setInputAction(onRightClick(false), Cesium.ScreenSpaceEventType.RIGHT_CLICK);
    handler.setInputAction(
      onRightClick(true),
      Cesium.ScreenSpaceEventType.RIGHT_CLICK,
      Cesium.KeyboardEventModifier.SHIFT,
    );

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
    </div>
  );
}
