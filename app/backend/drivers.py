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
        self.conn.mav.heartbeat_send(
            mavutil.mavlink.MAV_TYPE_QUADROTOR,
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
