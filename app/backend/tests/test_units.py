"""Behavior of the unit entity model and the telemetry broadcast contract."""

import pytest

from telemetry import decode_global_position_int
from units import Unit, unit_telemetry_message

VALID_FIELDS = {
    "lat": 446368000, "lon": -1240535000, "alt": 50000, "relative_alt": 8000,
    "vx": 0, "vy": 0, "vz": 0, "hdg": 18000, "time_boot_ms": 1,
}


def test_unit_defaults_to_own_faction_and_commandable():
    u = Unit(sysid=3)
    assert u.faction == "own"
    assert u.commandable is True


def test_unit_carries_vehicle_class_for_glyph_selection():
    # The glyph shape (X-frame vs dart) is chosen from the unit's vehicle class (ADR-0024); it must
    # ride the telemetry broadcast so the frontend knows which primitive to build.
    u = Unit(sysid=3, vehicle_class="plane")
    decoded = decode_global_position_int(sysid=3, fields=VALID_FIELDS)
    msg = unit_telemetry_message(u, decoded)
    assert msg["unit"]["vehicle_class"] == "plane"


def test_broadcast_surfaces_attitude_when_present():
    # Attitude (roll/pitch/yaw radians) is merged into the same decoded record GLOBAL_POSITION_INT
    # produces, so a single broadcast carries position + the latest attitude.
    decoded = decode_global_position_int(sysid=1, fields=VALID_FIELDS)
    decoded.update({"roll_rad": 0.3, "pitch_rad": -0.1, "yaw_rad": 1.57})
    msg = unit_telemetry_message(Unit(sysid=1), decoded)
    assert msg["unit"]["roll_rad"] == pytest.approx(0.3)
    assert msg["unit"]["pitch_rad"] == pytest.approx(-0.1)
    assert msg["unit"]["yaw_rad"] == pytest.approx(1.57)


def test_broadcast_surfaces_identity_and_telemetry():
    decoded = decode_global_position_int(sysid=1, fields=VALID_FIELDS)
    msg = unit_telemetry_message(Unit(sysid=1), decoded)

    assert msg["type"] == "unit_telemetry"
    unit = msg["unit"]
    assert unit["sysid"] == 1
    assert unit["faction"] == "own"
    assert unit["commandable"] is True
    # telemetry is merged into the same unit object the frontend renders
    assert unit["lat"] == pytest.approx(44.6368)
    assert unit["msl_m"] == pytest.approx(50.0)
