"""Behavior of telemetry decoding: raw MAVLink fields -> normalized SI unit telemetry."""

import math

import pytest

from telemetry import decode_attitude, decode_global_position_int, is_valid_fix


def test_decode_global_position_int_scales_to_si():
    # Raw GLOBAL_POSITION_INT fields as pymavlink reports them.
    fields = {
        "lat": 446368000,       # 1e7 degrees
        "lon": -1240535000,     # 1e7 degrees
        "alt": 50000,           # mm above MSL
        "relative_alt": 8000,   # mm above home
        "vx": 500,              # cm/s north
        "vy": -250,             # cm/s east
        "vz": 100,              # cm/s down
        "hdg": 18000,           # centidegrees
        "time_boot_ms": 12345,
    }

    t = decode_global_position_int(sysid=1, fields=fields)

    assert t["sysid"] == 1
    assert t["lat"] == pytest.approx(44.6368)
    assert t["lon"] == pytest.approx(-124.0535)
    assert t["msl_m"] == pytest.approx(50.0)
    assert t["relative_alt_m"] == pytest.approx(8.0)
    assert t["vx_ms"] == pytest.approx(5.0)
    assert t["vy_ms"] == pytest.approx(-2.5)
    assert t["heading_deg"] == pytest.approx(180.0)
    assert t["time_boot_ms"] == 12345


def test_decode_global_position_int_unknown_heading_is_none():
    # 65535 is MAVLink's "heading unknown" sentinel; it must not render as 655.35 degrees.
    fields = {
        "lat": 0, "lon": 0, "alt": 0, "relative_alt": 0,
        "vx": 0, "vy": 0, "vz": 0, "hdg": 65535, "time_boot_ms": 0,
    }
    t = decode_global_position_int(sysid=1, fields=fields)
    assert t["heading_deg"] is None


def test_zero_position_is_not_a_valid_fix():
    # A unit without GPS lock reports lat/lon 0,0 — must not render at the Gulf of Guinea.
    decoded = decode_global_position_int(sysid=1, fields={
        "lat": 0, "lon": 0, "alt": 0, "relative_alt": 0,
        "vx": 0, "vy": 0, "vz": 0, "hdg": 0, "time_boot_ms": 0,
    })
    assert is_valid_fix(decoded) is False


def test_real_position_is_a_valid_fix():
    decoded = decode_global_position_int(sysid=1, fields=dict(
        lat=446368000, lon=-1240535000, alt=50000, relative_alt=8000,
        vx=0, vy=0, vz=0, hdg=18000, time_boot_ms=1,
    ))
    assert is_valid_fix(decoded) is True


def test_decode_attitude_passes_radians_through():
    # ATTITUDE already reports roll/pitch/yaw in radians (distinct from heading-over-ground); the
    # frontend orients the unit glyph from these. Decode keeps the SI radians and tags the sysid.
    fields = {
        "roll": math.radians(20),    # banked 20 deg right
        "pitch": math.radians(-5),   # nose down 5 deg
        "yaw": math.radians(90),     # facing east
        "rollspeed": 0.0,
        "pitchspeed": 0.0,
        "yawspeed": 0.0,
        "time_boot_ms": 12345,
    }

    a = decode_attitude(sysid=2, fields=fields)

    assert a["sysid"] == 2
    assert a["roll_rad"] == pytest.approx(math.radians(20))
    assert a["pitch_rad"] == pytest.approx(math.radians(-5))
    assert a["yaw_rad"] == pytest.approx(math.radians(90))
