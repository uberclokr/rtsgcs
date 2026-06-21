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
