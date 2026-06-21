"""Registry of units keyed by listener slot.

A slot (the UDP listener index, 1..N) is distinct from the MAVLink target_system, which is learned
from the unit's HEARTBEAT and must be used for outbound commands (ADR-0004).
"""


class UnitRegistry:
    def __init__(self) -> None:
        self._target_systems: dict[int, int] = {}

    def note_heartbeat(self, slot: int, target_system: int) -> bool:
        """Record the slot's target_system. Returns True only on the *first* heartbeat for a slot —
        the registration moment when the backend fires its one-shot perf-param poll (ADR-0017)."""
        is_new = slot not in self._target_systems
        self._target_systems[slot] = target_system
        return is_new

    def target_system(self, slot: int) -> int | None:
        return self._target_systems.get(slot)

    def clear(self, slot: int) -> None:
        """Forget a slot so the next heartbeat re-registers (despawn / reboot re-poll)."""
        self._target_systems.pop(slot, None)
