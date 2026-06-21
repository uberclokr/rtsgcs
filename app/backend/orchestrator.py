"""Sim orchestrator: spawns/despawns simulated units and allocates their slots (ADR-0016).

The orchestrator owns a slot pool (1..pool_size, the parameterized ceiling from ADR-0006) and a
substrate *driver* (ADR-0014). Build-and-drop spawn (ADR-0016) is, server-side, just allocate-a-slot
+ start-a-unit; despawn is stop-a-unit + free-the-slot. The driver hides the substrate (mock this
slice; a SITL driver lands in Slice 10 behind the same `spawn(slot, spec)` / `despawn(slot)` seam),
so the orchestrator never knows whether a unit is a mock task or a container.

A spawn carries a frontend-sampled Cesium terrain height (ADR-0015): the GCS is the sole terrain
authority, so the unit's ground MSL is seeded from that sample rather than any onboard terrain model.
"""

from dataclasses import dataclass
from typing import Protocol


class PoolExhausted(Exception):
    """No free slot: the pool ceiling (NUM_DRONES) is fully occupied."""


@dataclass(frozen=True)
class SpawnSpec:
    """What to drop and where. A ground (tap) spawn is disarmed at rel_alt 0; the terrain sample
    seeds the unit's ground MSL so it renders on the Cesium surface. In-flight spawn (Slice 9) will
    raise rel_alt_m / armed — the fields exist now so the driver seam doesn't move."""

    vehicle_class: str
    lat: float
    lon: float
    terrain_msl_m: float  # frontend-sampled Cesium terrain height at the drop point (ADR-0015)
    rel_alt_m: float = 0.0  # 0 on the ground; raised for in-flight spawn (Slice 9)
    armed: bool = False  # ground spawns are disarmed


class SubstrateDriver(Protocol):
    """The substrate seam: start/stop a unit in a given slot. Implemented by MockDriver this slice;
    a SitlDriver (podman run / rm) lands in Slice 10 against the same interface."""

    async def spawn(self, slot: int, spec: SpawnSpec) -> None: ...

    async def despawn(self, slot: int) -> None: ...


class SimOrchestrator:
    def __init__(self, driver: SubstrateDriver, pool_size: int) -> None:
        self._driver = driver
        self._pool_size = pool_size
        self._occupied: set[int] = set()

    def occupied(self) -> list[int]:
        return sorted(self._occupied)

    def _allocate(self) -> int:
        for slot in range(1, self._pool_size + 1):
            if slot not in self._occupied:
                return slot
        raise PoolExhausted(f"all {self._pool_size} sim slots occupied")

    async def spawn(self, spec: SpawnSpec) -> int:
        slot = self._allocate()
        self._occupied.add(slot)
        try:
            await self._driver.spawn(slot, spec)
        except Exception:
            self._occupied.discard(slot)  # rollback so a failed start doesn't strand the slot
            raise
        return slot

    async def despawn(self, slot: int) -> None:
        if slot not in self._occupied:
            return  # freeing a free slot is a no-op
        await self._driver.despawn(slot)
        self._occupied.discard(slot)

    async def despawn_all(self) -> None:
        for slot in self.occupied():
            await self.despawn(slot)
