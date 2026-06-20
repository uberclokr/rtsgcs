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


def test_launch_order_emits_mavlink_and_status(app_with_listener):
    with TestClient(app_with_listener) as client:
        tx = mavutil.mavlink_connection("udpout:127.0.0.1:14651", source_system=17)
        with client.websocket_connect("/ws") as ws:
            tx.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_QUADROTOR,
                mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
            )
            tx.mav.global_position_int_send(
                1, 446368000, -1240535000, 50000, 0, 0, 0, 0, 18000
            )
            # Wait for telemetry so the backend has learned this unit's reply address.
            while ws.receive_json().get("type") != "unit_telemetry":
                pass

            ws.send_json(
                {"type": "order", "order": "launch", "sysids": [1], "params": {"alt": 30}}
            )

            lifecycle = None
            for _ in range(10):  # skip the initial "grounded" status, wait for "launching"
                m = ws.receive_json()
                if m.get("type") == "order_status" and m["sysid"] == 1:
                    lifecycle = m["lifecycle"]
                    if lifecycle == "launching":
                        break
            assert lifecycle == "launching"

        # The backend should have sent the copter launch choreography back to the vehicle.
        cmds = []
        for _ in range(30):
            msg = tx.recv_match(type=["COMMAND_LONG"], blocking=True, timeout=2)
            if msg is None:
                break
            cmds.append(msg.command)
        assert mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM in cmds
        assert mavutil.mavlink.MAV_CMD_NAV_TAKEOFF in cmds
