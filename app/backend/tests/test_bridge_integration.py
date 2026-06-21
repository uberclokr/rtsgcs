"""Integration: UDP MAVLink telemetry -> backend listener -> normalized unit JSON on /ws.

This exercises the whole Slice 0 spine through the real UDP socket and the real WebSocket,
not mocked internals.
"""

import importlib

import pytest
from fastapi.testclient import TestClient
from pymavlink import mavutil


@pytest.fixture
def app_with_listener(monkeypatch):
    # One unit on a private UDP port to avoid colliding with anything else on the box.
    monkeypatch.setenv("NUM_DRONES", "1")
    monkeypatch.setenv("UDP_BASE_PORT", "14651")
    import main

    importlib.reload(main)
    return main.app


def test_udp_telemetry_reaches_ws_client(app_with_listener):
    with TestClient(app_with_listener) as client:
        with client.websocket_connect("/ws") as ws:
            tx = mavutil.mavlink_connection("udpout:127.0.0.1:14651", source_system=17)
            # HEARTBEAT first so the backend learns target_system 17, then a position fix.
            tx.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_QUADROTOR,
                mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
            )
            tx.mav.global_position_int_send(
                1,            # time_boot_ms
                446368000,    # lat 1e7
                -1240535000,  # lon 1e7
                50000,        # alt mm MSL
                8000,         # relative_alt mm
                0, 0, 0,      # vx, vy, vz cm/s
                18000,        # hdg centideg
            )

            msg = ws.receive_json()

    assert msg["type"] == "unit_telemetry"
    unit = msg["unit"]
    assert unit["sysid"] == 1
    assert unit["faction"] == "own"
    assert unit["commandable"] is True
    assert unit["lat"] == pytest.approx(44.6368, abs=1e-4)
    assert unit["msl_m"] == pytest.approx(50.0)
    assert unit["heading_deg"] == pytest.approx(180.0)
