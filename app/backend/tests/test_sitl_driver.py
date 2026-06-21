"""The SITL substrate driver (ADR-0014, ADR-0015, Slice 10).

SitlDriver boots an ArduPilot SITL container via `podman run` and tears it down with `podman rm -f`,
re-implementing the reference `run_podman_sitl.sh` recipe server-side. The podman invocation is a
seam: an injected command-runner records the argv so we can assert the image, container name, env
seeding (HOME_LAT/HOME_LON/HOME_ALT from the spawn-point terrain sample), and UDP port mapping —
without a multi-GB image or a live container. SITL connects as a udpclient *into* the slot's udpin
listener, exactly like the mock loopback.
"""

import pytest

from drivers import SITL_IMAGE, SitlDriver
from orchestrator import SpawnSpec


class FakeRunner:
    """Records every podman argv list the driver runs; returns canned container ids."""

    def __init__(self) -> None:
        self.calls: list[list[str]] = []

    async def run(self, argv: list[str]) -> str:
        self.calls.append(argv)
        return "fake-container-id\n"


def sitl_spec(lat=44.6368, lon=-124.0535, terrain_msl_m=21.1, vehicle_class="copter") -> SpawnSpec:
    return SpawnSpec(
        vehicle_class=vehicle_class, lat=lat, lon=lon,
        terrain_msl_m=terrain_msl_m, substrate="sitl",
    )


def _argv_after(argv: list[str], flag: str) -> str:
    """Value following the first occurrence of `flag` in an argv list."""
    return argv[argv.index(flag) + 1]


async def test_spawn_issues_podman_run_with_the_sitl_image_and_slot_named_container():
    runner = FakeRunner()
    driver = SitlDriver(udp_base_port=14551, runner=runner)

    await driver.spawn(3, sitl_spec())

    assert len(runner.calls) == 1
    argv = runner.calls[0]
    assert argv[0] == "podman"
    assert argv[1] == "run"
    assert "-d" in argv  # detached
    assert _argv_after(argv, "--name") == "drone3"
    assert argv[-1] == SITL_IMAGE


async def test_spawn_seeds_home_lat_lon_alt_from_the_terrain_sample():
    # ADR-0015: HOME_ALT is the Cesium terrain height at the spawn point, not a hand-maintained
    # table; HOME_LAT/LON come straight from the drop point so SITL GPS is synchronized.
    runner = FakeRunner()
    driver = SitlDriver(udp_base_port=14551, runner=runner)

    await driver.spawn(1, sitl_spec(lat=44.7001, lon=-124.1234, terrain_msl_m=88.5))

    env = _collect_env(runner.calls[0])
    assert env["HOME_LAT"] == "44.7001"
    assert env["HOME_LON"] == "-124.1234"
    assert env["HOME_ALT"] == "88.5"


async def test_spawn_maps_the_sitl_stream_to_the_slots_udpin_port():
    # SITL connects in as a udpclient to UDP_BASE_PORT + slot - 1, the slot's listener port.
    runner = FakeRunner()
    driver = SitlDriver(udp_base_port=14551, runner=runner)

    await driver.spawn(2, sitl_spec())

    env = _collect_env(runner.calls[0])
    assert env["UDP_PORT"] == "14552"  # 14551 + 2 - 1
    assert env["SYSID"] == "2"


async def test_spawn_passes_vehicle_class_through_to_the_container():
    runner = FakeRunner()
    driver = SitlDriver(udp_base_port=14551, runner=runner)

    await driver.spawn(1, sitl_spec(vehicle_class="quadplane"))

    env = _collect_env(runner.calls[0])
    assert env["VEHICLE"] == "plane"  # quadplane runs the plane firmware
    assert env["MODEL"] == "quadplane"


async def test_despawn_force_removes_the_slots_container():
    runner = FakeRunner()
    driver = SitlDriver(udp_base_port=14551, runner=runner)

    await driver.spawn(4, sitl_spec())
    await driver.despawn(4)

    assert runner.calls[-1] == ["podman", "rm", "-f", "drone4"]


def _collect_env(argv: list[str]) -> dict[str, str]:
    """Parse `--env KEY=VAL` (or `-e KEY=VAL`) pairs from a podman argv list."""
    env: dict[str, str] = {}
    for i, tok in enumerate(argv):
        if tok in ("--env", "-e") and i + 1 < len(argv):
            k, _, v = argv[i + 1].partition("=")
            env[k] = v
    return env
