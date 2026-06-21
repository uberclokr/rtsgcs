"""Profile-driven mock flight dynamics (ADR-0017 + ADR-0014, Slice 8).

The mock driver used to ease lat/lon a fixed `APPROACH` fraction per tick — a unit snapped toward its
target regardless of how far away it was, which is not flight. These drive `_MockUnit.step` directly
with stepped time and assert the new behaviour: a commanded unit accelerates from rest toward its
profile cruise speed, then covers ground at ~cruise (so distance advances by ~cruise*dt, not a fixed
fraction of the remaining gap), and climbs at the profile climb rate. Copter and plane, having
different profiles, reach different speeds.
"""

import math

from drivers import _MockUnit
from orchestrator import SpawnSpec
from profiles import profile_for

# metres per degree of latitude (~111 km); good enough to convert the unit's lat advance to ground
# distance for these assertions.
M_PER_DEG_LAT = 111_320.0


def _ground_dist_m(unit, lat0, lon0):
    dlat_m = (unit.lat - lat0) * M_PER_DEG_LAT
    dlon_m = (unit.lon - lon0) * M_PER_DEG_LAT * math.cos(math.radians(lat0))
    return math.hypot(dlat_m, dlon_m)


def _make_unit(vehicle_class, *, far_north_deg=1.0):
    """A unit at the origin commanded far north so it spends the whole test in transit (never arrives)."""
    spec = SpawnSpec(vehicle_class=vehicle_class, lat=44.0, lon=-124.0, terrain_msl_m=0.0)
    unit = _MockUnit(slot=1, conn=None, spec=spec)
    unit.armed = True
    unit.target_lat = spec.lat + far_north_deg  # ~111 km north — effectively a long straight leg
    unit.target_lon = spec.lon
    return unit


def test_unit_accelerates_from_rest_toward_cruise():
    unit = _make_unit("copter")
    profile = profile_for("copter")
    dt = 0.2

    # First tick from rest covers far less ground than a cruise tick would.
    lat0, lon0 = unit.lat, unit.lon
    unit.step(dt)
    first_tick_m = _ground_dist_m(unit, lat0, lon0)
    assert first_tick_m < profile.cruise_speed_mps * dt * 0.6, "unit did not start slow (no accel)"

    # After enough time to ramp up, a single tick covers ~cruise*dt.
    for _ in range(int(10 / dt)):  # 10 s of flight — plenty to reach cruise
        unit.step(dt)
    lat1, lon1 = unit.lat, unit.lon
    unit.step(dt)
    steady_tick_m = _ground_dist_m(unit, lat1, lon1)
    # within 10% of cruise*dt (math has no approx helper, so an explicit tolerance)
    assert abs(steady_tick_m - profile.cruise_speed_mps * dt) <= profile.cruise_speed_mps * dt * 0.1, (
        f"steady tick {steady_tick_m:.3f} m not ~cruise*dt {profile.cruise_speed_mps * dt:.3f} m"
    )


def test_steady_state_is_cruise_not_a_fixed_fraction_of_remaining():
    # The old bug: easing a fixed fraction means tick distance shrinks as you near the target. With
    # real velocity, a unit far from its target covers the SAME ground each steady tick.
    unit = _make_unit("copter")
    profile = profile_for("copter")
    dt = 0.2
    for _ in range(int(20 / dt)):  # ramp well past cruise
        unit.step(dt)

    lat_a, lon_a = unit.lat, unit.lon
    unit.step(dt)
    tick_a = _ground_dist_m(unit, lat_a, lon_a)
    lat_b, lon_b = unit.lat, unit.lon
    unit.step(dt)
    tick_b = _ground_dist_m(unit, lat_b, lon_b)

    # Two consecutive steady ticks cover essentially the same distance (constant velocity).
    assert abs(tick_a - tick_b) <= tick_a * 0.02
    assert abs(tick_a - profile.cruise_speed_mps * dt) <= profile.cruise_speed_mps * dt * 0.1


def test_copter_and_plane_reach_different_speeds():
    dt = 0.2
    copter = _make_unit("copter")
    plane = _make_unit("plane")
    for _ in range(int(30 / dt)):  # ramp both to steady state
        copter.step(dt)
        plane.step(dt)

    def steady_speed(unit):
        lat0, lon0 = unit.lat, unit.lon
        unit.step(dt)
        return _ground_dist_m(unit, lat0, lon0) / dt

    plane_v = steady_speed(plane)
    copter_v = steady_speed(copter)
    assert plane_v > copter_v + 5.0, f"plane {plane_v:.1f} not clearly faster than copter {copter_v:.1f}"
    assert abs(copter_v - profile_for("copter").cruise_speed_mps) <= 2.0
    assert abs(plane_v - profile_for("plane").cruise_speed_mps) <= 3.0


def test_climb_integrates_at_profile_climb_rate():
    unit = _make_unit("copter")
    unit.target_lat, unit.target_lon = unit.lat, unit.lon  # no horizontal motion; isolate climb
    unit.target_rel_alt = 100.0
    profile = profile_for("copter")
    dt = 0.2

    unit.step(dt)
    assert abs(unit.rel_alt - profile.climb_rate_mps * dt) <= profile.climb_rate_mps * dt * 0.05

    for _ in range(int(2 / dt)):
        unit.step(dt)
    # After ~2.2 s at climb_rate, altitude is climb_rate * elapsed (well short of the 100 m target).
    expected = profile.climb_rate_mps * (dt * (int(2 / dt) + 1))
    assert abs(unit.rel_alt - expected) <= 0.5
    assert unit.rel_alt < 100.0
