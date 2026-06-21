"use client";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";
import { useMAVLink } from "@/hooks/useMAVLink";
import { selectableSysids, type Selection } from "@/lib/selection";
import {
  launchOrder,
  moveOrder,
  disarmOrder,
  verbOrder,
  chainAppendOrder,
  loiterHereOrder,
  needsLaunch,
} from "@/lib/orders";
import { cruiseAgl } from "@/lib/radialMenu";
import {
  applyCruiseAgl,
  selectionCruiseAgl,
  type CruiseAglState,
} from "@/lib/cruiseAltitude";
import {
  assignGroup,
  recallGroup,
  isDoubleTap,
  type ControlGroups,
  type Tap,
} from "@/lib/controlGroups";
import type { Bounds } from "@/lib/minimap";
import { regionAround } from "@/lib/operation";
import type { MoveTarget } from "@/lib/actionVisuals";
import Minimap from "@/components/Minimap";
import {
  DEFAULT_DRONE_MAX_HEIGHT,
  type BuildQueue,
  type Substrate,
  type VehicleClass,
  despawnOrder,
  spawnOrder,
} from "@/lib/spawn";
import DebugMenu from "@/components/DebugMenu";
import {
  DEFAULT_KEYMAP,
  STORAGE_KEY,
  VERB_ACTIONS,
  deserialize,
  rebind,
  resolveAction,
  serialize,
  type KeyAction,
  type Keymap,
} from "@/lib/keybindings";

const CesiumViewer = dynamic(() => import("@/components/CesiumViewer"), { ssr: false });

// Minimap operating region before the operation base is known: a fixed box around the historical sim
// base (mock_drone BASE_LAT/LON). Once the backend reports the operation base (ADR-0025) the region
// recenters on it via regionAround(); this is just the pre-handshake fallback.
const MINIMAP_BOUNDS: Bounds = { west: -124.094, east: -124.014, south: 44.597, north: 44.677 };

export interface CameraFocus {
  sysids: number[];
  nonce: number; // bump to re-trigger a fly-to even for the same group
}

export interface CameraGoto {
  lon: number;
  lat: number;
  nonce: number;
}

// Focus / POI (CONTEXT.md): an operator-camera marker dropped on a ground point; involves no
// aircraft. Persistent until cleared.
export interface Poi {
  id: number;
  lon: number;
  lat: number;
}

export default function Home() {
  const { units, orderStatus, operation, connected, sendOrder } = useMAVLink();
  const [selected, setSelected] = useState<Selection>([]);
  const [groups, setGroups] = useState<ControlGroups>({});
  const [cameraFocus, setCameraFocus] = useState<CameraFocus>({ sysids: [], nonce: 0 });
  const [cameraGoto, setCameraGoto] = useState<CameraGoto>({ lon: 0, lat: 0, nonce: 0 });
  const [pois, setPois] = useState<Poi[]>([]);
  const [followSelected, setFollowSelected] = useState(false);
  const [pendingMove, setPendingMove] = useState<{ lat: number; lon: number; grounded: number[]; alt: number } | null>(null);
  // Slice 15: the Move target the frontend last sent per unit (the backend's order_status reports
  // `order:"move"` but not the goto coords, ADR-0008). Drives the destination marker; pruned below
  // once a unit's order is no longer a Move (completed/overridden), so the marker clears.
  const [moveTargets, setMoveTargets] = useState<Record<number, MoveTarget>>({});
  // Debug/config menu + build-and-drop spawn (Slice 7, ADR-0016). When the build queue is non-empty
  // the globe enters placement mode: a click drops the queued units there.
  const [menuOpen, setMenuOpen] = useState(false);
  const [buildQueue, setBuildQueue] = useState<BuildQueue>({});
  // Which sim tier the drop runs on: mock (fast default) or SITL (real ArduPilot, ADR-0014).
  const [substrate, setSubstrate] = useState<Substrate>("mock");
  // DRONE_MAX_HEIGHT (Slice 9, ADR-0016): the AGL ceiling the hold-drag in-flight spawn clamps to.
  const [droneMaxHeight, setDroneMaxHeight] = useState(DEFAULT_DRONE_MAX_HEIGHT);
  // Customizable keybindings (Slice 11, #12): the persisted action→key map, the action currently
  // capturing its next keypress in the settings UI, and the last rejected-rebind message. Loaded from
  // localStorage after mount (so SSR and the client agree); saved on every change.
  const [keymap, setKeymap] = useState<Keymap>(DEFAULT_KEYMAP);
  const [capturingKey, setCapturingKey] = useState<KeyAction | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  useEffect(() => {
    setKeymap(deserialize(typeof window !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null));
  }, []);
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem(STORAGE_KEY, serialize(keymap));
  }, [keymap]);
  // Operation base (Slice 21b, ADR-0025): when the backend reports the base, fly the camera there once
  // (so the session opens centered on the established operation, not the hard-coded home) and recenter
  // the minimap region on it. Guarded by a ref so telemetry-driven re-renders don't re-trigger the fly.
  const flownBaseRef = useRef<string | null>(null);
  useEffect(() => {
    if (!operation) return;
    const key = `${operation.base.lat},${operation.base.lon}`;
    if (flownBaseRef.current === key) return;
    flownBaseRef.current = key;
    setCameraGoto((c) => ({ lon: operation.base.lon, lat: operation.base.lat, nonce: c.nonce + 1 }));
  }, [operation]);
  const minimapBounds = operation ? regionAround(operation.base) : MINIMAP_BOUNDS;
  // Cruise altitude (Slice 12, CONTEXT.md): the persistent per-unit AGL a tap-Move flies to. Keyed
  // by sysid so it survives de-/re-selection and control-group recall. Edited via the HUD readout/
  // slider and the hold-drag-on-selection; clamped to droneMaxHeight.
  const [cruiseAglState, setCruiseAglState] = useState<CruiseAglState>({});
  const count = Object.keys(units).length;
  const queuedTotal = Object.values(buildQueue).reduce((a, n) => a + (n ?? 0), 0);

  // The cruise AGL the current selection flies a tap-Move / Loiter-here to (the shared value when the
  // selection agrees, else the project default). Drives the HUD readout and the order altitude.
  const selCruiseAgl = selectionCruiseAgl(cruiseAglState, selected);
  // Persist a cruise AGL onto every selected unit (HUD slider + hold-drag both call this).
  const setSelectionCruiseAgl = (agl: number) =>
    setCruiseAglState((prev) => applyCruiseAgl(prev, selected, agl, droneMaxHeight));

  // Drop the whole queued build at the picked point, seeding each unit with the Cesium terrain height
  // sampled there (ADR-0015). A plain tap drops on the ground (relAltM 0, disarmed); a hold-drag-up
  // passes the chosen AGL so units arrive in-flight, armed and holding (Slice 9). One spawn intent
  // per queued unit; queue then empties.
  const handleSpawnDrop = (lat: number, lon: number, terrainMslM: number, relAltM = 0) => {
    let dropped = false;
    for (const [cls, n] of Object.entries(buildQueue) as [VehicleClass, number][]) {
      for (let i = 0; i < (n ?? 0); i++) {
        sendOrder(spawnOrder(cls, lat, lon, terrainMslM, substrate, relAltM));
        dropped = true;
      }
    }
    if (dropped) setBuildQueue({});
  };

  // Right-click moves the selection; Shift+right-click appends a waypoint to its chain (Slice 5).
  // Either way a grounded unit gets the Launch prompt first — no silent arm.
  const handleMoveRequest = (lat: number, lon: number, shift = false) => {
    if (selected.length === 0) return;
    // The selection's persistent cruise AGL (Slice 12) is the Move/waypoint target altitude. For a
    // group, the backend's grid_formation/layering centers its footprint-scaled layers on this AGL
    // (Slice 20); until that merges it is simply the single Move altitude.
    const alt = selCruiseAgl;
    const grounded = needsLaunch(selected, orderStatus);
    if (grounded.length > 0) {
      setPendingMove({ lat, lon, grounded, alt }); // prompt before arming anything
    } else if (shift) {
      sendOrder(chainAppendOrder(selected, lat, lon, alt));
    } else {
      sendOrder(moveOrder(selected, lat, lon, alt));
      // Remember each moved unit's destination so the marker has a place to sit (Slice 15). Prune
      // entries for units no longer Moving so the map stays bounded to the live fleet.
      setMoveTargets((prev) => {
        const next: Record<number, MoveTarget> = {};
        for (const [idStr, t] of Object.entries(prev)) {
          if (orderStatus[Number(idStr)]?.order === "move") next[Number(idStr)] = t;
        }
        for (const id of selected) next[id] = { lat, lon, alt };
        return next;
      });
    }
  };

  // Only surface a remembered Move target while that unit's order is still a Move (completed or
  // overridden Moves drop out, so the destination marker clears, Slice 15). Derived, not stored, so
  // there is no cascading setState; the underlying map is pruned lazily when the next Move is sent.
  const activeMoveTargets = useMemo<Record<number, MoveTarget>>(() => {
    const out: Record<number, MoveTarget> = {};
    for (const [idStr, target] of Object.entries(moveTargets)) {
      const id = Number(idStr);
      if (id in units && orderStatus[id]?.order === "move") out[id] = target;
    }
    return out;
  }, [moveTargets, units, orderStatus]);

  // Radial order menu (ADR-0020): the option chosen on hold-release. Maps the option id from
  // lib/radialMenu to a command through the existing order path. Empty-terrain Loiter-here flies the
  // selection to hold a chosen point (with the same Launch-prompt guard as a Move); Focus-POI is a
  // camera/marker action with no aircraft (CONTEXT.md), so it drops a POI and frames the camera.
  // Cruise altitude (Slice 12) comes through the cruiseAgl() seam: the selection's persistent
  // cruise_agl when set, else the default. Entity actions (Orbit/Gimbal-lock) are stubbed for Slice 23.
  const handleRadialAction = (
    optionId: string,
    ctx: { lat: number; lon: number; terrainMslM: number; sysid: number | null },
  ) => {
    const alt = cruiseAgl({ cruise_agl: selCruiseAgl }); // Slice 12 seam: the selection's cruise AGL
    switch (optionId) {
      case "move":
        handleMoveRequest(ctx.lat, ctx.lon, false);
        return;
      case "loiter_here": {
        if (selected.length === 0) return;
        const grounded = needsLaunch(selected, orderStatus);
        if (grounded.length > 0) setPendingMove({ lat: ctx.lat, lon: ctx.lon, grounded, alt });
        else sendOrder(loiterHereOrder(selected, ctx.lat, ctx.lon, alt));
        return;
      }
      case "focus_poi":
        setPois((p) => [...p, { id: Date.now(), lon: ctx.lon, lat: ctx.lat }]);
        setCameraGoto((c) => ({ lon: ctx.lon, lat: ctx.lat, nonce: c.nonce + 1 }));
        return;
      case "orbit":
      case "gimbal_lock":
        // Slice 23 (infrastructure-targetable actions) fleshes these out against ctx.sysid; the
        // gesture + menu primitive is already in place, so it only adds order dispatch here.
        return;
    }
  };

  // Latest state for the once-registered keyboard handler to read without re-binding.
  const selectedRef = useRef(selected);
  const groupsRef = useRef(groups);
  const unitsRef = useRef(units);
  const lastTapRef = useRef<Tap | null>(null);
  const keymapRef = useRef(keymap);
  const capturingKeyRef = useRef(capturingKey);
  useEffect(() => {
    selectedRef.current = selected;
    groupsRef.current = groups;
    unitsRef.current = units;
    keymapRef.current = keymap;
    capturingKeyRef.current = capturingKey;
  });

  // Order verbs + control groups (Slice 4), with verb/toggle keys resolved through the customizable
  // keymap (Slice 11, #12). Control-group digits stay positional; selection clicks stay in CesiumViewer.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Rebind capture: while the keybinds settings UI is capturing, the next keypress sets that
      // binding instead of firing an order. Escape cancels; a clashing/illegal key surfaces an error.
      const capturing = capturingKeyRef.current;
      if (capturing) {
        e.preventDefault();
        if (e.key === "Escape") {
          setCapturingKey(null);
          setKeyError(null);
          return;
        }
        const res = rebind(keymapRef.current, capturing, e.key);
        if (res.ok) {
          setKeymap(res.map);
          setKeyError(null);
        } else {
          setKeyError(res.error);
        }
        setCapturingKey(null);
        return;
      }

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

      const action = resolveAction(keymapRef.current, e);
      if (action === "toggleMenu") {
        e.preventDefault(); // toggle the debug/config menu (also a button, AC #1)
        setMenuOpen((v) => !v);
        return;
      }
      if (action === "toggleFollow") {
        setFollowSelected((v) => !v); // toggle follow-selected camera (works regardless of selection)
        return;
      }
      if (!sel.length) return; // remaining shortcuts are orders on the selection
      if (action === "disarm") {
        e.preventDefault();
        sendOrder(disarmOrder(sel));
        return;
      }
      const verb = action ? VERB_ACTIONS[action] : undefined;
      if (verb) sendOrder(verbOrder(verb, sel));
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
        moveTargets={activeMoveTargets}
        onMoveRequest={handleMoveRequest}
        onRadialAction={handleRadialAction}
        pois={pois}
        onCrash={(sysids) => sendOrder(disarmOrder(sysids))}
        cameraFocus={cameraFocus}
        cameraGoto={cameraGoto}
        followSelected={followSelected}
        placingSpawn={queuedTotal > 0}
        onSpawnDrop={handleSpawnDrop}
        droneMaxHeight={droneMaxHeight}
        onCruiseAglDrag={setSelectionCruiseAgl}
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
        {followSelected && <div className="text-fuchsia-300">follow: on</div>}
        {operation && (
          <div data-testid="operation-base" className="text-white/70">
            base: {operation.base.lat.toFixed(4)}, {operation.base.lon.toFixed(4)}{" "}
            <span
              data-testid="operation-source"
              className={
                operation.source === "geolocation"
                  ? "text-emerald-300"
                  : operation.source === "override"
                    ? "text-amber-300"
                    : "text-white/50"
              }
            >
              ({operation.source})
            </span>
          </div>
        )}
      </div>

      {/* Debug/config menu toggle (button + ` hotkey, AC #1). */}
      <button
        className="absolute left-3 top-32 z-20 rounded bg-black/60 px-2.5 py-1 font-mono text-xs text-white/90 backdrop-blur hover:bg-black/80"
        onClick={() => setMenuOpen((v) => !v)}
        title="debug/config menu (`)"
      >
        ☰ debug
      </button>

      {menuOpen && (
        <DebugMenu
          buildQueue={buildQueue}
          onBuildQueueChange={setBuildQueue}
          substrate={substrate}
          onSubstrateChange={setSubstrate}
          droneMaxHeight={droneMaxHeight}
          onDroneMaxHeightChange={setDroneMaxHeight}
          selected={selected}
          onDespawn={(sysids) => sendOrder(despawnOrder(sysids))}
          keymap={keymap}
          capturingKey={capturingKey}
          keyError={keyError}
          onStartCapture={(action) => {
            setKeyError(null);
            setCapturingKey(action);
          }}
          onResetKeys={() => {
            setKeyError(null);
            setCapturingKey(null);
            setKeymap(DEFAULT_KEYMAP);
          }}
          onClose={() => setMenuOpen(false)}
        />
      )}

      {queuedTotal > 0 && (
        <div className="pointer-events-none absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded bg-emerald-700/80 px-3 py-1 font-mono text-xs text-white backdrop-blur">
          build-and-drop: click the globe to drop {queuedTotal} queued unit{queuedTotal > 1 ? "s" : ""}
        </div>
      )}

      {/* Cruise-altitude HUD (Slice 12, CONTEXT.md): readout + slider for the current selection's
          persistent cruise AGL, the AGL a tap-Move flies to. On-theme with the cyan HUD. Editable
          only with a selection; hold-drag on the globe sets it too. */}
      {selected.length > 0 && queuedTotal === 0 && (
        <div
          data-testid="cruise-hud"
          className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-2 rounded border border-cyan-400/40 bg-black/60 px-3 py-1.5 font-mono text-xs text-cyan-200 backdrop-blur"
        >
          <span className="tracking-wide text-cyan-300/80">cruise AGL</span>
          <input
            type="range"
            min={0}
            max={droneMaxHeight}
            step={1}
            value={selCruiseAgl}
            onChange={(e) => setSelectionCruiseAgl(Number(e.target.value))}
            className="h-1 w-40 cursor-pointer accent-cyan-400"
            aria-label="cruise altitude (m AGL)"
          />
          <span data-testid="cruise-readout" className="w-14 text-right font-bold text-cyan-100">
            {Math.round(selCruiseAgl)} m
          </span>
        </div>
      )}

      <Minimap
        units={units}
        selected={selected}
        bounds={minimapBounds}
        onNavigate={(lon, lat) => setCameraGoto((c) => ({ lon, lat, nonce: c.nonce + 1 }))}
      />

      <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded bg-black/50 px-3 py-1.5 font-mono text-xs text-white/60 backdrop-blur">
        ` debug menu · WASD/arrows/edge pan · F follow · minimap click · right-click move · shift+right-click waypoint · X stop · H hold · R rtl · L land · ⌫ disarm · Ctrl+1-9 group · 1-9 recall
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
                  sendOrder(launchOrder(pendingMove.grounded, pendingMove.alt));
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
