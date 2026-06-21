"""Airframe recognition (Slice 19, ADR-0017): a targeted PARAM_REQUEST_READ poll whose replies
override a unit's authored Profile speed/accel fields, while the footprint stays authored.

These tests exercise the pure recognition layer (param sets + the override store) with no MAVLink —
the listener wiring is covered by the bridge integration test.
"""

from dataclasses import replace

from profiles import profile_for
from recognition import (
    PERF_PARAMS,
    ProfileStore,
    perf_param_names,
)


def test_perf_param_names_are_targeted_per_class_not_a_dump():
    # Each known class polls a small, named set — never a wildcard / full-dump sentinel.
    for vc in ("copter", "quadplane", "plane", "rover"):
        names = perf_param_names(vc)
        assert 0 < len(names) <= 6  # a handful, not the whole tree
        assert all(isinstance(n, str) and n for n in names)
    # The copter set polls horizontal speed + accel at minimum (the fields params can supply).
    assert "WPNAV_SPEED" in perf_param_names("copter")
    assert "WPNAV_ACCEL" in perf_param_names("copter")


def test_unknown_class_falls_back_to_copter_param_set():
    assert perf_param_names("not-a-real-class") == perf_param_names("copter")


def test_store_defaults_to_authored_profile():
    store = ProfileStore()
    # An un-polled slot keeps the authored per-class profile verbatim.
    assert store.effective(slot=1, vehicle_class="copter") == profile_for("copter")
    assert store.effective(slot=2, vehicle_class="plane") == profile_for("plane")


def test_param_value_overrides_matching_speed_field():
    store = ProfileStore()
    authored = profile_for("copter")
    # WPNAV_SPEED is centimetres/second in ArduPilot; 900 cm/s -> 9.0 m/s cruise.
    store.apply_param(slot=1, vehicle_class="copter", param_id="WPNAV_SPEED", value=900.0)
    eff = store.effective(slot=1, vehicle_class="copter")
    assert eff.cruise_speed_mps == 9.0
    assert eff.cruise_speed_mps != authored.cruise_speed_mps


def test_footprint_and_turn_radius_stay_authored_after_override():
    store = ProfileStore()
    authored = profile_for("copter")
    store.apply_param(slot=1, vehicle_class="copter", param_id="WPNAV_SPEED", value=700.0)
    store.apply_param(slot=1, vehicle_class="copter", param_id="WPNAV_ACCEL", value=250.0)
    eff = store.effective(slot=1, vehicle_class="copter")
    # No MAVLink param drives footprint or turn radius — they remain the authored catalog values.
    assert eff.footprint_m == authored.footprint_m
    assert eff.turn_radius_m == authored.turn_radius_m


def test_multiple_params_accumulate_via_replace_not_mutation():
    store = ProfileStore()
    authored = profile_for("plane")
    # ArduPlane cruise airspeed AIRSPEED_CRUISE is m/s directly.
    store.apply_param(slot=3, vehicle_class="plane", param_id="AIRSPEED_CRUISE", value=22.0)
    eff = store.effective(slot=3, vehicle_class="plane")
    assert eff.cruise_speed_mps == 22.0
    # The authored Profile object is frozen and untouched (override builds a new one via replace).
    assert profile_for("plane") == authored


def test_unmapped_param_is_ignored():
    store = ProfileStore()
    authored = profile_for("copter")
    store.apply_param(slot=1, vehicle_class="copter", param_id="NOT_A_PERF_PARAM", value=5.0)
    assert store.effective(slot=1, vehicle_class="copter") == authored


def test_clear_resets_a_slot_to_authored():
    store = ProfileStore()
    store.apply_param(slot=1, vehicle_class="copter", param_id="WPNAV_SPEED", value=900.0)
    store.clear(1)
    assert store.effective(slot=1, vehicle_class="copter") == profile_for("copter")


def test_perf_params_table_maps_into_real_profile_fields():
    # Every mapping target must be a real (frozen) Profile field that override can replace.
    sample = profile_for("copter")
    for entries in PERF_PARAMS.values():
        for spec in entries.values():
            assert hasattr(sample, spec.field)
            # The converter turns a raw param value into a float the field accepts.
            assert isinstance(spec.to_si(1.0), float)
