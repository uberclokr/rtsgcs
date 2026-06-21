"""Substrate selection in the orchestrator (ADR-0014, Slice 10).

A spawn carries a `substrate` ("mock" default, "sitl" optional). The orchestrator routes the spawn
to the matching driver, leaving the mock path byte-for-byte unchanged when no substrate is named.
"""

import pytest

from orchestrator import SimOrchestrator, SpawnSpec


class RecordingDriver:
    def __init__(self) -> None:
        self.spawned: dict[int, SpawnSpec] = {}
        self.despawned: list[int] = []

    async def spawn(self, slot: int, spec: SpawnSpec) -> None:
        self.spawned[slot] = spec

    async def despawn(self, slot: int) -> None:
        self.despawned.append(slot)


def spec(substrate="mock") -> SpawnSpec:
    return SpawnSpec(
        vehicle_class="copter", lat=44.6, lon=-124.0,
        terrain_msl_m=50.0, substrate=substrate,
    )


async def test_default_substrate_is_mock():
    assert SpawnSpec(vehicle_class="copter", lat=0, lon=0, terrain_msl_m=0).substrate == "mock"


async def test_mock_spawn_routes_to_the_mock_driver():
    mock = RecordingDriver()
    sitl = RecordingDriver()
    orch = SimOrchestrator({"mock": mock, "sitl": sitl}, pool_size=3)

    slot = await orch.spawn(spec(substrate="mock"))

    assert slot in mock.spawned
    assert sitl.spawned == {}


async def test_sitl_spawn_routes_to_the_sitl_driver():
    mock = RecordingDriver()
    sitl = RecordingDriver()
    orch = SimOrchestrator({"mock": mock, "sitl": sitl}, pool_size=3)

    slot = await orch.spawn(spec(substrate="sitl"))

    assert slot in sitl.spawned
    assert mock.spawned == {}


async def test_despawn_routes_to_the_substrate_that_owns_the_slot():
    mock = RecordingDriver()
    sitl = RecordingDriver()
    orch = SimOrchestrator({"mock": mock, "sitl": sitl}, pool_size=3)

    slot = await orch.spawn(spec(substrate="sitl"))
    await orch.despawn(slot)

    assert sitl.despawned == [slot]
    assert mock.despawned == []


async def test_single_driver_arg_still_works_as_the_mock_default():
    # Back-compat: passing one driver (the Slice 7 signature) keeps it as the "mock" substrate.
    mock = RecordingDriver()
    orch = SimOrchestrator(mock, pool_size=2)

    slot = await orch.spawn(spec(substrate="mock"))

    assert slot in mock.spawned
