"""Behavior of grid formation expansion (ADR-0010): a group Move -> per-unit deconflicted goals."""

import math

import pytest

from formation import grid_formation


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
