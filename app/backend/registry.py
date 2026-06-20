"""Registry of units keyed by listener slot.

A slot (the UDP listener index, 1..N) is distinct from the MAVLink target_system, which is learned
from the unit's HEARTBEAT and must be used for outbound commands (ADR-0004).
"""


class UnitRegistry:
    def __init__(self) -> None:
        self._target_systems: dict[int, int] = {}

    def note_heartbeat(self, slot: int, target_system: int) -> None:
        self._target_systems[slot] = target_system

    def target_system(self, slot: int) -> int | None:
        return self._target_systems.get(slot)
