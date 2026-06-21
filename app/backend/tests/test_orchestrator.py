"""Behavior of the sim orchestrator: slot-pool allocation + driver dispatch (ADR-0016).

The orchestrator owns a slot pool (1..NUM_DRONES) and a substrate driver. Spawn allocates a free
slot and asks the driver to start a unit there; despawn stops the unit and frees the slot. The pool
is a ceiling, not a fixed fleet — exhaustion is reported, not crashed. The driver edge (UDP/asyncio)
is faked here; the real MockDriver is exercised over UDP in test_mock_driver.
"""

import pytest

from orchestrator import PoolExhausted, SimOrchestrator, SpawnSpec


class FakeDriver:
    """Records spawn/despawn calls and the spec each slot was started with."""

    def __init__(self) -> None:
        self.spawned: dict[int, SpawnSpec] = {}
        self.despawned: list[int] = []

    async def spawn(self, slot: int, spec: SpawnSpec) -> None:
        self.spawned[slot] = spec

    async def despawn(self, slot: int) -> None:
        self.despawned.append(slot)
        self.spawned.pop(slot, None)


def ground_spec(lat=44.6, lon=-124.0, terrain_msl_m=50.0, vehicle_class="copter") -> SpawnSpec:
    return SpawnSpec(
        vehicle_class=vehicle_class, lat=lat, lon=lon, terrain_msl_m=terrain_msl_m
    )


async def test_spawn_allocates_a_free_slot_and_starts_the_driver():
    driver = FakeDriver()
    orch = SimOrchestrator(driver, pool_size=3)

    slot = await orch.spawn(ground_spec())

    assert slot in (1, 2, 3)
    assert driver.spawned[slot] == ground_spec()
    assert orch.occupied() == [slot]


async def test_spawn_carries_terrain_height_so_the_unit_is_seeded_to_ground():
    # ADR-0015: the frontend samples Cesium terrain at the click point; the spawn carries it and the
    # orchestrator seeds the unit's ground MSL with it. A ground (tap) spawn is disarmed at rel_alt 0.
    driver = FakeDriver()
    orch = SimOrchestrator(driver, pool_size=3)

    slot = await orch.spawn(ground_spec(terrain_msl_m=123.5))

    spec = driver.spawned[slot]
    assert spec.terrain_msl_m == 123.5
    assert spec.rel_alt_m == 0.0  # ground spawn
    assert spec.armed is False  # spawned disarmed


async def test_each_spawn_takes_a_distinct_slot():
    driver = FakeDriver()
    orch = SimOrchestrator(driver, pool_size=3)

    slots = {await orch.spawn(ground_spec()) for _ in range(3)}

    assert slots == {1, 2, 3}


async def test_despawn_frees_the_slot_for_reuse():
    driver = FakeDriver()
    orch = SimOrchestrator(driver, pool_size=2)
    a = await orch.spawn(ground_spec())
    b = await orch.spawn(ground_spec())

    await orch.despawn(a)

    assert driver.despawned == [a]
    assert orch.occupied() == [b]
    # The freed slot can be re-allocated.
    c = await orch.spawn(ground_spec())
    assert c == a


async def test_despawn_batch_frees_every_slot():
    driver = FakeDriver()
    orch = SimOrchestrator(driver, pool_size=3)
    slots = [await orch.spawn(ground_spec()) for _ in range(3)]

    await orch.despawn_all()

    assert sorted(driver.despawned) == sorted(slots)
    assert orch.occupied() == []


async def test_pool_exhaustion_is_reported_not_crashed():
    driver = FakeDriver()
    orch = SimOrchestrator(driver, pool_size=1)
    await orch.spawn(ground_spec())

    with pytest.raises(PoolExhausted):
        await orch.spawn(ground_spec())


async def test_despawning_a_free_slot_is_a_noop():
    driver = FakeDriver()
    orch = SimOrchestrator(driver, pool_size=2)

    await orch.despawn(2)  # never spawned

    assert driver.despawned == []
    assert orch.occupied() == []
