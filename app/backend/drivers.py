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
from profiles import profile_for

RATE_HZ = 5.0

# Local-tangent-plane conversion: at our latitudes, 1 deg lat ~ 111.32 km; 1 deg lon scales by
# cos(lat). Good enough to integrate metres-per-second back into the lat/lon the telemetry contract
# carries, over the short legs a sim unit flies.
_M_PER_DEG_LAT = 111_320.0

# Attitude synthesis (ADR-0024): the mock has no IMU, so it fabricates a believable attitude from
# its motion — bank from turn rate, nose pitch from climb — for the glyph to read.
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


def _arrival_speed(remaining_m: float, max_accel: float) -> float:
    """Speed at which the unit can still brake to a stop exactly at the target (v = sqrt(2*a*d)).
    Capping cruise by this near the target lets the unit decelerate into its destination instead of
    overshooting — and lands it (no jitter) once the remaining distance is sub-metre."""
    return math.sqrt(2.0 * max_accel * max(remaining_m, 0.0))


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
        # The unit's performance profile (ADR-0017) drives its dynamics: cruise/accel/climb come from
        # the authored per-class catalog keyed by the spawn's vehicle class.
        self.profile = profile_for(spec.vehicle_class)
        self.ground_speed = 0.0  # current horizontal speed (m/s); ramps toward profile cruise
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
                elif m.command in (mavutil.mavlink.MAV_CMD_NAV_TAKEOFF,
                                   mavutil.mavlink.MAV_CMD_NAV_VTOL_TAKEOFF):
                    # Copter/plane NAV_TAKEOFF and quadplane VTOL takeoff both arm-and-climb here; the
                    # mock has no runway/transition model, so a VTOL takeoff reads like any climb.
                    self.armed = True
                    self.target_rel_alt = m.param7
                elif m.command == mavutil.mavlink.MAV_CMD_DO_SET_MODE:
                    self._set_mode(int(m.param2))  # Slice-4 verbs ride DO_SET_MODE
                elif m.command == mavutil.mavlink.MAV_CMD_DO_VTOL_TRANSITION:
                    pass  # quadplane fixed-wing<->VTOL transition (ADR-0019): no mock dynamics effect
            elif t == "SET_POSITION_TARGET_GLOBAL_INT":
                self.target_lat = m.lat_int / 1e7
                self.target_lon = m.lon_int / 1e7
                self.target_rel_alt = m.alt

    def _set_mode(self, mode: int):
        # Map the per-class custom-mode number (commander.py) to a mock effect. Verbs are encoded
        # differently per firmware, so the mock recognises every class's hold/RTL/land numbers:
        #   hold:  copter LOITER=5, plane LOITER=12, quadplane QLOITER=19, rover HOLD=4
        #   RTL:   copter 6, plane/rover/quadplane 11/21
        #   land:  copter LAND=9, quadplane QLAND=20  (plane/rover have none)
        if mode in (4, 5, 12, 19):  # Loiter / Hold / Stop — freeze over the current spot
            self.target_lat, self.target_lon = self.lat, self.lon
        elif mode in (6, 11, 21):  # RTL / QRTL — fly home and come down
            self.target_lat, self.target_lon = self.home_lat, self.home_lon
            self.target_rel_alt = 0.0
        elif mode in (9, 20):  # Land / QLAND — descend in place
            self.target_lat, self.target_lon = self.lat, self.lon
            self.target_rel_alt = 0.0

    def step(self, dt: float):
        """Integrate one tick of profile-driven flight dynamics (ADR-0017).

        Vertical: climb/descend at the profile climb rate toward the target altitude.
        Horizontal: ramp ground speed toward cruise at the profile accel, decelerating into the
        target (so it stops there instead of overshooting), then advance lat/lon by velocity*dt along
        the bearing — real metres over dt, not the old fixed `APPROACH` fraction of the remaining gap.
        """
        p = self.profile

        # Vertical: move at the profile climb rate, clamped so we never overshoot the target altitude.
        dz = self.target_rel_alt - self.rel_alt
        self.rel_alt += max(-p.climb_rate_mps * dt, min(p.climb_rate_mps * dt, dz))

        # Horizontal distance and bearing to the target, in the local tangent plane.
        cos_lat = math.cos(math.radians(self.lat))
        dx = (self.target_lon - self.lon) * _M_PER_DEG_LAT * cos_lat  # east, metres
        dy = (self.target_lat - self.lat) * _M_PER_DEG_LAT            # north, metres
        remaining_m = math.hypot(dx, dy)
        if remaining_m < 1e-6:
            self.ground_speed = 0.0  # at the target: hold position
            return

        # Target speed = cruise, but capped near the destination so we can brake to a stop on arrival.
        target_speed = min(p.cruise_speed_mps, _arrival_speed(remaining_m, p.max_accel_mps2))
        # Accelerate/decelerate toward that speed at the profile accel.
        dv = target_speed - self.ground_speed
        self.ground_speed += max(-p.max_accel_mps2 * dt, min(p.max_accel_mps2 * dt, dv))
        self.ground_speed = max(0.0, self.ground_speed)

        # Advance along the bearing by velocity*dt, never stepping past the target this tick.
        travel_m = min(self.ground_speed * dt, remaining_m)
        ux, uy = dx / remaining_m, dy / remaining_m  # unit bearing
        self.lat += (travel_m * uy) / _M_PER_DEG_LAT
        self.lon += (travel_m * ux) / (_M_PER_DEG_LAT * cos_lat)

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


# ── SITL substrate driver (ADR-0014, ADR-0015, Slice 10) ──────────────────────────────────────────

SITL_IMAGE = "ardupilot-sitl:4.6.3"  # the locally-built ArduPilot SITL image (see reference docker/)

# vehicle_class -> (VEHICLE firmware, MODEL flag) for the container entrypoint. QuadPlanes run the
# plane firmware with the quadplane model — MAV_TYPE alone can't distinguish them (see CLAUDE.md).
_VEHICLE_MODEL = {
    "copter": ("copter", ""),
    "plane": ("plane", ""),
    "quadplane": ("plane", "quadplane"),
    "rover": ("rover", ""),
}


def _fmt(x: float) -> str:
    """Render a coordinate/altitude without scientific notation or trailing zeros, e.g. 44.7001."""
    return f"{x:.7f}".rstrip("0").rstrip(".")


class SubprocessRunner:
    """Default command-runner: shells out to podman, returns stdout. Injected so tests can record
    argv instead of launching a multi-GB container (the live boot is a seam, not a test dependency)."""

    async def run(self, argv: list[str]) -> str:
        proc = await asyncio.create_subprocess_exec(
            *argv,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        out, err = await proc.communicate()
        if proc.returncode != 0:
            raise RuntimeError(f"{' '.join(argv)} failed ({proc.returncode}): {err.decode().strip()}")
        return out.decode()


class SitlDriver:
    """Boots an ArduPilot SITL container per slot (podman run) and tears it down (podman rm -f),
    re-implementing reference/backend/run_podman_sitl.sh server-side (we read the recipe; we do not
    import it). HOME_LAT/LON come from the drop point and HOME_ALT from the Cesium terrain sample
    (ADR-0015) so SITL's flat ground sits on the rendered surface. SITL connects in as a udpclient to
    the slot's udpin listener (UDP_BASE_PORT + slot - 1), exactly like the mock loopback, so nothing
    downstream knows the substrate. The podman call is injected (`runner`) for testability."""

    def __init__(self, udp_base_port: int, runner=None, image: str = SITL_IMAGE) -> None:
        self._udp_base_port = udp_base_port
        self._runner = runner or SubprocessRunner()
        self._image = image

    def _container(self, slot: int) -> str:
        return f"drone{slot}"

    def _run_argv(self, slot: int, spec: SpawnSpec) -> list[str]:
        vehicle, model = _VEHICLE_MODEL.get(spec.vehicle_class, ("copter", ""))
        port = self._udp_base_port + slot - 1
        # --net=host so the container's udpclient reaches the host-bound udpin listener directly.
        return [
            "podman", "run", "-d",
            "--name", self._container(slot),
            "--net=host",
            "--env", f"VEHICLE={vehicle}",
            "--env", f"MODEL={model}",
            "--env", f"SYSID={slot}",
            "--env", f"HOME_LAT={_fmt(spec.lat)}",
            "--env", f"HOME_LON={_fmt(spec.lon)}",
            "--env", f"HOME_ALT={_fmt(spec.terrain_msl_m)}",  # Cesium terrain seed (ADR-0015)
            "--env", f"UDP_PORT={port}",
            self._image,
        ]

    async def spawn(self, slot: int, spec: SpawnSpec) -> None:
        await self._runner.run(self._run_argv(slot, spec))

    async def despawn(self, slot: int) -> None:
        # Force-remove: rm -f stops a running container and deletes it in one call, freeing the name
        # so the slot can be re-spawned.
        await self._runner.run(["podman", "rm", "-f", self._container(slot)])
