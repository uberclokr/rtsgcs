"""Substrate drivers behind the orchestrator's spawn/despawn seam (ADR-0014).

This slice implements the **mock** driver: each spawned unit is an in-process asyncio task that
emits HEARTBEAT + GLOBAL_POSITION_INT on udpout:127.0.0.1:(UDP_BASE_PORT+slot-1) — looping back into
the backend's existing udpin listener — and reads commands the backend sends back, running simple
per-tick flight dynamics. This is the flight logic formerly in the external mock_drone.py, now owned
server-side so spawn = start-task and despawn = stop-task (mock_drone.py is retired). The SITL driver
(podman run / rm) lands in Slice 10 against this same interface.
"""

import asyncio
import math
import time

from pymavlink import mavutil

from orchestrator import SpawnSpec

RATE_HZ = 5.0
CLIMB_RATE = 8.0  # m/s
APPROACH = 0.08  # fraction of remaining horizontal distance closed per tick
MAX_BANK = math.radians(35)  # rad: roll a turning unit leans into; clamps the turn-rate->roll map
BANK_PER_YAWRATE = 6.0  # rad of bank per rad/s of yaw rate, pre-clamp (a believable coordinated turn)
PITCH_PER_CLIMB = math.radians(4)  # nose pitch per m/s of climb

# A spawned vehicle class maps to the MAVLink MAV_TYPE its heartbeat reports, so the frontend can
# pick the glyph (X-frame copter vs dart fixed-wing, ADR-0024). QuadPlane reports FIXED_WING like a
# plane (it's distinguished by Q_ENABLE elsewhere); both render as a dart here.
_CLASS_MAV_TYPE = {
    "copter": mavutil.mavlink.MAV_TYPE_QUADROTOR,
    "plane": mavutil.mavlink.MAV_TYPE_FIXED_WING,
    "quadplane": mavutil.mavlink.MAV_TYPE_FIXED_WING,
    "rover": mavutil.mavlink.MAV_TYPE_GROUND_ROVER,
}


class _MockUnit:
    """One simulated unit: holds state, obeys commands, integrates a tick, and emits telemetry.

    `ground_msl_m` is the Cesium-sampled terrain height seeded at spawn (ADR-0015); the unit's MSL
    is that ground plus its relative altitude, so it renders on the Cesium surface. A ground spawn
    starts disarmed at rel_alt 0; the spec's rel_alt/armed let an in-flight spawn (Slice 9) start
    aloft without moving this seam.
    """

    def __init__(self, slot: int, conn, spec: SpawnSpec):
        self.slot = slot
        self.conn = conn
        self.vehicle_class = spec.vehicle_class  # picks the heartbeat MAV_TYPE -> glyph (ADR-0024)
        self.ground_msl_m = spec.terrain_msl_m
        self.lat = spec.lat
        self.lon = spec.lon
        self.rel_alt = spec.rel_alt_m
        self.armed = spec.armed
        self.home_lat = self.lat  # launch point, for RTL
        self.home_lon = self.lon
        self.target_rel_alt = spec.rel_alt_m
        self.target_lat = self.lat
        self.target_lon = self.lon
        # Attitude state (ADR-0024): roll is derived from turn rate, so remember the last heading
        # and the AGL we climbed from between sends to estimate yaw-rate and climb.
        self._prev_yaw = 0.0
        self._prev_rel_alt = self.rel_alt

    def handle_commands(self):
        while True:
            m = self.conn.recv_match(blocking=False)
            if m is None:
                return
            t = m.get_type()
            if t == "COMMAND_LONG":
                if m.command == mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM:
                    self.armed = m.param1 == 1  # arm (1) / disarm (0, incl. forced crash reaction)
                elif m.command == mavutil.mavlink.MAV_CMD_NAV_TAKEOFF:
                    self.armed = True
                    self.target_rel_alt = m.param7
                elif m.command == mavutil.mavlink.MAV_CMD_DO_SET_MODE:
                    self._set_mode(int(m.param2))  # Slice-4 verbs ride DO_SET_MODE
            elif t == "SET_POSITION_TARGET_GLOBAL_INT":
                self.target_lat = m.lat_int / 1e7
                self.target_lon = m.lon_int / 1e7
                self.target_rel_alt = m.alt

    def _set_mode(self, mode: int):
        # ArduCopter custom modes: LOITER=5 hold, RTL=6 return+land, LAND=9 descend in place.
        if mode == 5:  # Loiter / Hold / Stop — freeze over the current spot
            self.target_lat, self.target_lon = self.lat, self.lon
        elif mode == 6:  # RTL — fly home and come down
            self.target_lat, self.target_lon = self.home_lat, self.home_lon
            self.target_rel_alt = 0.0
        elif mode == 9:  # Land — descend in place
            self.target_lat, self.target_lon = self.lat, self.lon
            self.target_rel_alt = 0.0

    def step(self, dt: float):
        dz = self.target_rel_alt - self.rel_alt
        self.rel_alt += max(-CLIMB_RATE * dt, min(CLIMB_RATE * dt, dz))
        self.lat += (self.target_lat - self.lat) * APPROACH
        self.lon += (self.target_lon - self.lon) * APPROACH

    def send(self, t: float):
        bearing = math.atan2(self.target_lon - self.lon, self.target_lat - self.lat)
        mav_type = _CLASS_MAV_TYPE.get(self.vehicle_class, mavutil.mavlink.MAV_TYPE_QUADROTOR)
        self.conn.mav.heartbeat_send(
            mav_type,
            mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
        )
        self.conn.mav.global_position_int_send(
            int(t * 1000),
            int(self.lat * 1e7), int(self.lon * 1e7),
            int((self.ground_msl_m + self.rel_alt) * 1000),  # MSL = seeded ground + AGL
            int(self.rel_alt * 1000),
            0, 0, 0,
            int((math.degrees(bearing) % 360) * 100),
        )
        self._send_attitude(t, bearing)

    def _send_attitude(self, t: float, yaw: float):
        """Emit a believable ATTITUDE (ADR-0024): yaw tracks heading, the unit banks into its turn
        (roll from the yaw rate between sends), and pitches with its climb. SITL/the real autopilot
        report a true attitude; the mock synthesizes one so glyphs visibly bank/pitch."""
        dt = 1.0 / RATE_HZ
        yaw_rate = math.atan2(math.sin(yaw - self._prev_yaw), math.cos(yaw - self._prev_yaw)) / dt
        roll = max(-MAX_BANK, min(MAX_BANK, BANK_PER_YAWRATE * yaw_rate))
        climb_rate = (self.rel_alt - self._prev_rel_alt) / dt
        pitch = max(-MAX_BANK, min(MAX_BANK, PITCH_PER_CLIMB * climb_rate))
        self._prev_yaw = yaw
        self._prev_rel_alt = self.rel_alt
        self.conn.mav.attitude_send(
            int(t * 1000), roll, pitch, yaw, 0.0, 0.0, 0.0,
        )


class MockDriver:
    """Owns one asyncio task per occupied slot. spawn() starts it, despawn() cancels and closes the
    socket — freeing the loopback port for the slot to be re-used."""

    def __init__(self, udp_base_port: int):
        self._udp_base_port = udp_base_port
        self._tasks: dict[int, asyncio.Task] = {}
        self._conns: dict[int, object] = {}

    async def spawn(self, slot: int, spec: SpawnSpec) -> None:
        port = self._udp_base_port + slot - 1
        conn = mavutil.mavlink_connection(f"udpout:127.0.0.1:{port}", source_system=slot)
        unit = _MockUnit(slot, conn, spec)
        self._conns[slot] = conn
        self._tasks[slot] = asyncio.create_task(self._run(unit))

    async def despawn(self, slot: int) -> None:
        task = self._tasks.pop(slot, None)
        if task is not None:
            task.cancel()
            try:
                await task
            except asyncio.CancelledError:
                pass
        conn = self._conns.pop(slot, None)
        if conn is not None:
            conn.close()

    async def _run(self, unit: _MockUnit) -> None:
        dt = 1.0 / RATE_HZ
        t0 = time.time()
        try:
            while True:
                t = time.time() - t0
                await asyncio.to_thread(unit.handle_commands)
                unit.step(dt)
                unit.send(t)
                await asyncio.sleep(dt)
        except asyncio.CancelledError:
            raise
