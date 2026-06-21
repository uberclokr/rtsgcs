"""RTSGCS backend — FastAPI + pymavlink telemetry bridge (Slice 0 spine).

One UDP listener per unit slot (count parameterized, ADR-0006). Each listener learns the unit's
MAVLink target_system from HEARTBEAT (ADR-0004) and broadcasts normalized SI telemetry (ADR-0007)
to all /ws clients. The order executor and intent handling arrive in later slices.
"""

import asyncio
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from pymavlink import mavutil

import json

from commander import MavCommander
from drivers import MockDriver, SitlDriver
from executor import AIRBORNE, OrderExecutor
from formation import grid_formation, transit_layers
from operation import DEFAULT_BASE, OperationManager
from profiles import profile_for
from orchestrator import PoolExhausted, SimOrchestrator, SpawnSpec
from recognition import ProfileStore, perf_param_names
from registry import UnitRegistry
from telemetry import decode_attitude, decode_global_position_int, is_valid_fix
from units import Unit, unit_telemetry_message

NUM_DRONES = int(os.environ.get("NUM_DRONES", "6"))
UDP_BASE_PORT = int(os.environ.get("UDP_BASE_PORT", "14551"))


def _env_latlon(prefix: str) -> tuple[float, float] | None:
    """Read a (lat, lon) pair from {prefix}_LAT/{prefix}_LON, or None if either is unset."""
    lat, lon = os.environ.get(f"{prefix}_LAT"), os.environ.get(f"{prefix}_LON")
    if lat is None or lon is None:
        return None
    return (float(lat), float(lon))


# Operation base (ADR-0025): the configured default (fallback when geolocation is unavailable) and an
# optional override. Setting OPERATION_BASE_LAT/LON pre-establishes the base deterministically — the
# path dev, CI, and visual-verify take so they never depend on real GPS. BASE_LAT/LON (shared with
# mock_drone) overrides the built-in default; absent that, DEFAULT_BASE (the prior fixed location).
DEFAULT_OP_BASE = _env_latlon("BASE") or DEFAULT_BASE
OVERRIDE_OP_BASE = _env_latlon("OPERATION_BASE")


class ConnectionManager:
    """Fan-out to all connected /ws clients; prunes sockets that error on send."""

    def __init__(self) -> None:
        self.active: list[WebSocket] = []

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.active.append(ws)

    def disconnect(self, ws: WebSocket) -> None:
        if ws in self.active:
            self.active.remove(ws)

    async def broadcast(self, message: dict) -> None:
        for ws in list(self.active):
            try:
                await ws.send_json(message)
            except Exception:
                self.disconnect(ws)


manager = ConnectionManager()
registry = UnitRegistry()
units: dict[int, Unit] = {}
positions: dict[int, tuple[float, float]] = {}  # sysid -> (lat, lon), latest fix
latest_telemetry: dict[int, dict] = {}  # sysid -> latest decoded telemetry, for snapshot-on-connect
spawn_classes: dict[int, str] = {}  # slot -> vehicle_class from its spawn, for the render glyph
executors: dict[int, OrderExecutor] = {}
profiles = ProfileStore()  # slot -> effective performance profile; param polls override the authored
                           # defaults for real/SITL units (ADR-0017); mock units keep the catalog one.
orchestrator: SimOrchestrator | None = None  # set in lifespan; owns the sim slot pool (ADR-0016)
op_manager = OperationManager(default_base=DEFAULT_OP_BASE, override_base=OVERRIDE_OP_BASE)


def order_status_message(slot: int) -> dict:
    return {"type": "order_status", "sysid": slot, **executors[slot].status()}


def operation_message(op) -> dict:
    """The operation base + how it was decided, for the client to center its camera/region on."""
    return {
        "type": "operation",
        "base": {"lat": op.base_lat, "lon": op.base_lon},
        "source": op.source,
    }


async def send_snapshot(ws: WebSocket) -> None:
    """Replay current state to a just-connected client so a browser refresh never strands an
    in-flight order (PRD story 29). The executors are authoritative and keep flying; this rehydrates
    the reconnecting UI's telemetry, lifecycle, active order, and queued chain. Iterate a copy so a
    concurrent listener adding a unit mid-snapshot can't mutate the dict under us."""
    # If an operation is already active (a configured override, or an earlier client established it),
    # hand the base to this client immediately so it centers correctly even before its own geolocation
    # resolves — and so a late joiner can never move the base (ADR-0025).
    if op_manager.active:
        await ws.send_json(operation_message(op_manager.current))
    for slot, unit in list(units.items()):
        decoded = latest_telemetry.get(slot)
        if decoded is not None:
            await ws.send_json(unit_telemetry_message(unit, decoded))
        if slot in executors:
            await ws.send_json(order_status_message(slot))


async def mavlink_listener(slot: int, conn) -> None:
    """Read MAVLink for one slot; learn target_system; broadcast normalized telemetry."""
    while True:
        msg = await asyncio.to_thread(conn.recv_match, blocking=True, timeout=1.0)
        if msg is None:
            continue
        mtype = msg.get_type()
        if mtype == "HEARTBEAT":
            if registry.note_heartbeat(slot, msg.get_srcSystem()):
                # First heartbeat for this slot = registration. Fire the one-shot airframe-recognition
                # poll (ADR-0017): a *targeted* PARAM_REQUEST_READ per perf param (never a full
                # PARAM_REQUEST_LIST dump). Replies arrive as PARAM_VALUE below and override the
                # authored Profile. Mock units never answer, so they keep the authored profile.
                vehicle_class = spawn_classes.get(slot, "copter")
                commander = executors[slot].commander
                for param_id in perf_param_names(vehicle_class):
                    commander.param_request_read(param_id)
        elif mtype == "PARAM_VALUE":
            # A polled perf param landed: fold it onto this slot's effective profile (ADR-0017).
            # Unrecognised params (e.g. unrelated PARAM_VALUE traffic) are ignored by the store.
            pid = msg.param_id
            if isinstance(pid, bytes):
                pid = pid.decode("ascii", "ignore")
            profiles.apply_param(
                slot, spawn_classes.get(slot, "copter"), pid.rstrip("\x00"), msg.param_value
            )
        elif mtype == "ATTITUDE":
            # Attitude (roll/pitch/yaw, ADR-0024) arrives on its own message; merge it into the slot's
            # latest decoded telemetry and rebroadcast so the glyph banks/pitches between fixes. Skip
            # until a position has established the unit (no fix -> nothing to orient yet).
            prev = latest_telemetry.get(slot)
            unit = units.get(slot)
            if prev is None or unit is None:
                continue
            att = decode_attitude(slot, msg.to_dict())
            prev = {**prev, "roll_rad": att["roll_rad"],
                    "pitch_rad": att["pitch_rad"], "yaw_rad": att["yaw_rad"]}
            latest_telemetry[slot] = prev
            await manager.broadcast(unit_telemetry_message(unit, prev))
        elif mtype == "GLOBAL_POSITION_INT":
            decoded = decode_global_position_int(slot, msg.to_dict())
            if not is_valid_fix(decoded):
                continue  # skip units that haven't acquired a GPS lock yet
            # Carry any attitude already learned for this slot through the new position broadcast.
            prev = latest_telemetry.get(slot)
            if prev is not None:
                for k in ("roll_rad", "pitch_rad", "yaw_rad"):
                    if k in prev:
                        decoded[k] = prev[k]
            positions[slot] = (decoded["lat"], decoded["lon"])
            latest_telemetry[slot] = decoded
            is_new = slot not in units
            unit = units.setdefault(
                slot, Unit(sysid=slot, vehicle_class=spawn_classes.get(slot, "copter"))
            )
            await manager.broadcast(unit_telemetry_message(unit, decoded))
            ex = executors.get(slot)
            if ex is not None:
                if is_new:
                    await manager.broadcast(order_status_message(slot))  # initial lifecycle
                before = ex.status()
                ex.on_telemetry(decoded)
                if ex.status() != before:
                    await manager.broadcast(order_status_message(slot))


@asynccontextmanager
async def lifespan(app: FastAPI):
    # NUM_DRONES is the pool ceiling (ADR-0006), not a fixed fleet: the udpin listeners + executors
    # for every slot stand ready, but no units exist until build-and-drop spawns them (ADR-0016).
    global orchestrator
    conns = []
    tasks = []
    for i in range(NUM_DRONES):
        slot = i + 1
        port = UDP_BASE_PORT + i
        conn = mavutil.mavlink_connection(f"udpin:0.0.0.0:{port}")  # binds the socket now
        conns.append(conn)
        executors[slot] = OrderExecutor(MavCommander(conn, slot, registry))
        tasks.append(asyncio.create_task(mavlink_listener(slot, conn)))
    # Two substrate tiers (ADR-0014): the rich mock by default, optional ArduPilot SITL. Both feed
    # the same udpin listeners, so the substrate never leaks past the orchestrator.
    orchestrator = SimOrchestrator(
        {"mock": MockDriver(UDP_BASE_PORT), "sitl": SitlDriver(UDP_BASE_PORT)},
        pool_size=NUM_DRONES,
    )
    try:
        yield
    finally:
        await orchestrator.despawn_all()
        for t in tasks:
            t.cancel()
        for c in conns:
            c.close()


app = FastAPI(title="RTSGCS", lifespan=lifespan)


@app.get("/")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "rtsgcs-backend"}


@app.websocket("/ws")
async def ws_endpoint(ws: WebSocket) -> None:
    await manager.connect(ws)
    await send_snapshot(ws)
    try:
        while True:
            raw = await ws.receive_text()
            try:
                msg = json.loads(raw)
            except (ValueError, TypeError):
                continue
            mtype = msg.get("type")
            if mtype == "order":
                await handle_order(msg)
            elif mtype == "spawn":
                await handle_spawn(msg)
            elif mtype == "despawn":
                await handle_despawn(msg)
            elif mtype == "join_operation":
                await handle_join_operation(msg, ws)
    except WebSocketDisconnect:
        manager.disconnect(ws)


async def handle_join_operation(msg: dict, ws: WebSocket) -> None:
    """A connecting client offers its browser geolocation (or null when denied/unavailable). The
    first one establishes the operation base; later clients join and the base is held (ADR-0025).
    Either way we reply with the active base so the client centers its camera/region on it."""
    lat, lon = msg.get("lat"), msg.get("lon")
    geo = (float(lat), float(lon)) if lat is not None and lon is not None else None
    op = op_manager.establish(geo)
    await ws.send_json(operation_message(op))


async def handle_spawn(msg: dict) -> None:
    """Build-and-drop spawn (ADR-0016): allocate a sim slot and drop a unit there. The terrain
    height is the frontend's Cesium sample at the click point (ADR-0015), seeding the unit's ground
    MSL. A ground (tap) spawn lands disarmed at rel_alt 0; the unit then streams in via its loopback
    listener like any other. Pool exhaustion is surfaced to the operator, not crashed."""
    if orchestrator is None:
        return
    substrate = msg.get("substrate", "mock")
    rel_alt_m = float(msg.get("rel_alt_m", 0.0))
    armed = bool(msg.get("armed", False)) and rel_alt_m > 0
    spec = SpawnSpec(
        vehicle_class=msg.get("vehicle_class", "copter"),
        lat=msg["lat"],
        lon=msg["lon"],
        terrain_msl_m=msg["terrain_msl_m"],
        substrate=substrate,
        rel_alt_m=rel_alt_m if armed else 0.0,  # in-flight (hold) drop carries a non-zero AGL
        armed=armed,
    )
    try:
        slot = await orchestrator.spawn(spec)
        spawn_classes[slot] = spec.vehicle_class  # so the unit renders the right glyph (ADR-0024)
        # Rebind the slot's executor to the spawned vehicle class so its Launch choreography and verb
        # semantics match the airframe (ADR-0012/0019) — the slot's pool executor was built copter at
        # startup. Reuse the slot's commander (its socket); the executor keeps the commander's class
        # in step. SITL adds initializing=True below.
        ex = executors[slot]
        if ex.vehicle_class != spec.vehicle_class:
            executors[slot] = OrderExecutor(ex.commander, spec.vehicle_class)
        if armed and substrate == "mock":
            # In-flight (hold-drag) spawn (Slice 9, ADR-0016) is substrate-honest: a MOCK unit appears
            # already up and holding (LOITER), so its executor starts AIRBORNE rather than running the
            # ground Launch choreography — a Move/Stop acts immediately. (A SITL in-flight spawn instead
            # boots grounded and climbs; that path is handled by the substrate == "sitl" block below.)
            ex = executors.get(slot)
            if ex is not None:
                ex.lifecycle = AIRBORNE
                ex.order = None
                await manager.broadcast(order_status_message(slot))
    except PoolExhausted:
        await manager.broadcast(
            {"type": "spawn_rejected", "reason": "pool_exhausted",
             "occupied": orchestrator.occupied()}
        )
        return
    if substrate == "sitl":
        # SITL needs ~30-60 s of EKF spin-up before its first valid fix (ADR-0015). Mark the slot's
        # executor INITIALIZING and surface it now, so the UI shows the boot state before telemetry
        # arrives; on_telemetry clears it to grounded/airborne once the EKF settles.
        ex = executors[slot]
        executors[slot] = OrderExecutor(ex.commander, spec.vehicle_class, initializing=True)
        await manager.broadcast(order_status_message(slot))


async def handle_despawn(msg: dict) -> None:
    """Despawn one unit or a batch: stop each slot's mock unit, free the slot, and clear its
    server-side state so a later re-spawn into the same slot starts clean (grounded, no order)."""
    if orchestrator is None:
        return
    for sysid in msg.get("sysids", []):
        await orchestrator.despawn(sysid)
        _clear_slot(sysid)


def _clear_slot(slot: int) -> None:
    """Drop a despawned slot's telemetry/lifecycle state and reset its executor. The frontend's own
    staleness pruning removes the unit once telemetry stops; this keeps the backend snapshot honest."""
    units.pop(slot, None)
    positions.pop(slot, None)
    latest_telemetry.pop(slot, None)
    spawn_classes.pop(slot, None)
    profiles.clear(slot)   # drop the recognised override so a re-spawn re-polls from authored (ADR-0017)
    registry.clear(slot)   # forget the target_system so the next unit's heartbeat re-registers + re-polls
    ex = executors.get(slot)
    if ex is not None:
        executors[slot] = OrderExecutor(ex.commander, ex.vehicle_class)


async def handle_order(msg: dict) -> None:
    sysids = msg.get("sysids", [])
    if msg.get("order") == "move":
        # Expand a group Move into per-unit deconflicted goals (ADR-0010, refined by ADR-0018):
        # footprint-scaled grid cells plus a distinct transit altitude layer per unit. Units without
        # a known position fall back to the raw target. A single-unit Move stays a plain goto (no
        # layer) — size-aware transit only matters when units share airspace.
        p = msg.get("params", {})
        target = (p["lat"], p["lon"], p["alt"])
        members = [(s, *positions[s]) for s in sysids if s in positions]
        footprints = {
            s: profile_for(spawn_classes.get(s, "copter")).footprint_m for s, _, _ in members
        }
        goals = grid_formation(members, target, footprints=footprints) if members else {}
        # Layer separation applies only to genuine groups; a lone unit translates at its arrival alt.
        layers = transit_layers(members, base_alt=p["alt"]) if len(members) > 1 else {}
        for sysid in sysids:
            ex = executors.get(sysid)
            if ex is None:
                continue
            lat, lon, alt = goals.get(sysid, target)
            params = {"lat": lat, "lon": lon, "alt": alt}
            if sysid in layers:
                params["layer"] = layers[sysid]
            ex.submit({"order": "move", "params": params})
            await manager.broadcast(order_status_message(sysid))
    else:
        for sysid in sysids:
            ex = executors.get(sysid)
            if ex is None:
                continue
            ex.submit(msg)
            await manager.broadcast(order_status_message(sysid))
