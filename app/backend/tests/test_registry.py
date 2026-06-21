"""Behavior of the unit registry: learning the MAVLink target_system per listener slot."""

from registry import UnitRegistry


def test_target_system_is_learned_from_heartbeat_and_distinct_from_slot():
    reg = UnitRegistry()
    # Before any HEARTBEAT, the slot's MAVLink target_system is unknown.
    assert reg.target_system(slot=1) is None

    # A HEARTBEAT teaches us the real target_system, which need not equal the slot index.
    reg.note_heartbeat(slot=1, target_system=17)
    assert reg.target_system(slot=1) == 17


def test_slots_track_target_systems_independently():
    reg = UnitRegistry()
    reg.note_heartbeat(slot=1, target_system=17)
    reg.note_heartbeat(slot=2, target_system=42)
    assert reg.target_system(slot=1) == 17
    assert reg.target_system(slot=2) == 42
