"""Behavior of grid formation expansion (ADR-0010): a group Move -> per-unit deconflicted goals."""

import math

import pytest

from formation import grid_formation, transit_layers


def test_single_unit_goes_to_the_target():
    goals = grid_formation([(1, 44.0, -124.0)], (44.6, -124.0, 30.0))
    lat, lon, alt = goals[1]
    assert lat == pytest.approx(44.6)
    assert lon == pytest.approx(-124.0)
    assert alt == pytest.approx(30.0)


def test_group_gets_distinct_horizontal_goals_and_altitude_layers():
    members = [(i, 44.0, -124.0) for i in range(1, 5)]  # 4 units co-located
    goals = grid_formation(members, (44.6, -124.0, 30.0))
    horiz = {(round(la, 6), round(lo, 6)) for la, lo, _ in goals.values()}
    alts = [a for _, _, a in goals.values()]
    assert len(horiz) == 4  # no two units share a horizontal position
    assert len(set(alts)) == 4  # each unit on its own altitude layer


def test_grid_is_centred_on_the_target():
    members = [(i, 44.0, -124.0) for i in range(1, 5)]
    goals = grid_formation(members, (44.6, -124.0, 30.0))
    mean_lat = sum(la for la, _, _ in goals.values()) / 4
    mean_lon = sum(lo for _, lo, _ in goals.values()) / 4
    assert mean_lat == pytest.approx(44.6, abs=1e-4)
    assert mean_lon == pytest.approx(-124.0, abs=1e-4)


def test_spread_is_perpendicular_to_travel_bearing():
    # target due north of the group -> units fan out east-west (longitude), not north-south.
    members = [(1, 44.0, -124.0), (2, 44.0, -124.0)]
    goals = grid_formation(members, (44.6, -124.0, 30.0))
    (la1, lo1, _), (la2, lo2, _) = goals[1], goals[2]
    assert abs(la1 - la2) < 1e-7  # same latitude
    assert abs(lo1 - lo2) > 1e-5  # different longitude


# ── Footprint-scaled spacing (Slice 20, ADR-0018) ──


def _max_pairwise_m(goals):
    """Largest horizontal separation (m) between any two cells — a proxy for grid spacing."""
    pts = list(goals.values())
    best = 0.0
    for i in range(len(pts)):
        for j in range(i + 1, len(pts)):
            la1, lo1, _ = pts[i]
            la2, lo2, _ = pts[j]
            mlat = math.radians((la1 + la2) / 2)
            dlat = math.radians(la2 - la1)
            dlon = math.radians(lo2 - lo1) * math.cos(mlat)
            best = max(best, 6371000.0 * math.hypot(dlat, dlon))
    return best


def test_grid_spacing_scales_with_footprint():
    members = [(i, 44.0, -124.0) for i in range(1, 5)]
    target = (44.6, -124.0, 30.0)
    small = grid_formation(members, target, footprints={i: 1.5 for i in range(1, 5)})
    large = grid_formation(members, target, footprints={i: 3.5 for i in range(1, 5)})
    # A larger airframe footprint must open up the grid (more clearance between cells).
    assert _max_pairwise_m(large) > _max_pairwise_m(small)


def test_spacing_keyed_to_largest_footprint_in_group():
    # Clearance must satisfy the biggest airframe: a mixed group spaces like the largest member.
    members = [(i, 44.0, -124.0) for i in range(1, 5)]
    target = (44.6, -124.0, 30.0)
    mixed = grid_formation(members, target, footprints={1: 1.5, 2: 1.5, 3: 1.5, 4: 3.5})
    all_large = grid_formation(members, target, footprints={i: 3.5 for i in range(1, 5)})
    assert _max_pairwise_m(mixed) == pytest.approx(_max_pairwise_m(all_large))


def test_footprints_default_keeps_legacy_spacing():
    # Omitting footprints preserves the ADR-0010 fixed-spacing behavior.
    members = [(i, 44.0, -124.0) for i in range(1, 5)]
    target = (44.6, -124.0, 30.0)
    assert grid_formation(members, target) == grid_formation(members, target, footprints=None)


# ── Altitude-layer transit separation (Slice 20, ADR-0018) ──


def test_transit_layers_are_distinct_per_unit():
    members = [(i, 44.0, -124.0) for i in range(1, 7)]
    layers = transit_layers(members, base_alt=30.0)
    assert set(layers) == {1, 2, 3, 4, 5, 6}
    assert len(set(layers.values())) == 6  # no two units share a layer


def test_transit_layers_step_up_from_base():
    members = [(i, 44.0, -124.0) for i in range(1, 4)]
    layers = transit_layers(members, base_alt=30.0, gap=10.0)
    # Each unit gets base + k*gap with k unique and >= 0; all at or above base.
    assert min(layers.values()) >= 30.0
    assert sorted(layers.values()) == [30.0, 40.0, 50.0]


def test_transit_layers_deterministic_by_sysid():
    members = [(3, 44.0, -124.0), (1, 44.0, -124.0), (2, 44.0, -124.0)]
    a = transit_layers(members, base_alt=30.0, gap=10.0)
    b = transit_layers(list(reversed(members)), base_alt=30.0, gap=10.0)
    assert a == b  # ordering of input does not change the assignment
