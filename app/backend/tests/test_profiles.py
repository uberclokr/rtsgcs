"""The authored per-class performance-profile catalog (ADR-0017, CONTEXT.md "Performance profile").

The catalog is the single source of a unit's cruise/accel/climb/turn/footprint, consumed by mock
dynamics (Slice 8), separation (Slice 18) and recognition (Slice 19/20). These assert the contract
those consumers rely on: every class resolves, every entry carries a footprint, and the classes
differ in the ways the slice promises (copter pivots in place and out-accelerates the fixed-wing;
plane cruises fastest; rover never climbs).
"""

import pytest

from profiles import Profile, profile_for, vehicle_classes


def test_every_class_resolves_to_a_profile_with_a_footprint():
    for vc in vehicle_classes():
        p = profile_for(vc)
        assert isinstance(p, Profile)
        assert p.footprint_m > 0, f"{vc} has no footprint — separation/pathing need it (ADR-0017)"


def test_catalog_covers_the_four_vehicle_classes():
    assert set(vehicle_classes()) == {"copter", "quadplane", "plane", "rover"}


def test_unknown_class_falls_back_to_copter():
    assert profile_for("not-a-real-class") == profile_for("copter")


def test_speed_and_accel_differ_across_classes():
    copter = profile_for("copter")
    quadplane = profile_for("quadplane")
    plane = profile_for("plane")

    # Plane is the fastest class; copter the most agile (highest accel).
    assert plane.cruise_speed_mps > copter.cruise_speed_mps
    assert quadplane.cruise_speed_mps > copter.cruise_speed_mps
    assert copter.max_accel_mps2 > plane.max_accel_mps2


def test_fixed_wing_has_a_real_turn_radius_copter_pivots_in_place():
    assert profile_for("copter").turn_radius_m == 0.0
    assert profile_for("plane").turn_radius_m > 0.0


def test_rover_never_climbs():
    assert profile_for("rover").climb_rate_mps == 0.0
