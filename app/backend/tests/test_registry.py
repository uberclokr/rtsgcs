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


def test_note_heartbeat_reports_first_registration_once():
    # The first HEARTBEAT that teaches a slot its target_system is a *registration* — the moment the
    # backend fires the one-shot perf-param poll (ADR-0017). Subsequent heartbeats are not.
    reg = UnitRegistry()
    assert reg.note_heartbeat(slot=1, target_system=17) is True   # registers
    assert reg.note_heartbeat(slot=1, target_system=17) is False  # already known


def test_clear_allows_re_registration():
    # A despawned/rebooted slot must re-register so the poll re-fires for the next unit there.
    reg = UnitRegistry()
    reg.note_heartbeat(slot=1, target_system=17)
    reg.clear(1)
    assert reg.target_system(slot=1) is None
    assert reg.note_heartbeat(slot=1, target_system=99) is True
