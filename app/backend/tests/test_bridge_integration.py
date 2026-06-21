"""Integration: UDP MAVLink telemetry -> backend listener -> normalized unit JSON on /ws.

This exercises the whole Slice 0 spine through the real UDP socket and the real WebSocket,
not mocked internals.
"""

import importlib
import time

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


def test_disarm_order_emits_forced_disarm_mavlink(app_with_listener):
    # The terrain-crash reaction: the frontend sends a `disarm` order, the backend force-disarms the
    # vehicle (param1=0, param2=21196) and the unit returns to grounded. Exercised end-to-end through
    # the real UDP + WebSocket path. Launch first so there's a real airborne -> grounded transition.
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
            while ws.receive_json().get("type") != "unit_telemetry":
                pass

            ws.send_json({"type": "order", "order": "launch", "sysids": [1], "params": {"alt": 30}})
            for _ in range(10):  # wait until it leaves grounded
                m = ws.receive_json()
                if m.get("type") == "order_status" and m["lifecycle"] == "launching":
                    break

            ws.send_json({"type": "order", "order": "disarm", "sysids": [1]})
            lifecycle = None
            for _ in range(10):  # break as soon as the disarm grounds it
                m = ws.receive_json()
                if m.get("type") == "order_status" and m["sysid"] == 1:
                    lifecycle = m["lifecycle"]
                    if lifecycle == "grounded":
                        break
            assert lifecycle == "grounded"

        # Among the COMMAND_LONGs the vehicle received, the forced disarm (param1=0, param2=21196).
        # The launch's arm is also an ARM_DISARM but with param1=1, so filter on param1==0.
        disarm = None
        for _ in range(30):
            msg = tx.recv_match(type=["COMMAND_LONG"], blocking=True, timeout=2)
            if msg is None:
                break
            if msg.command == mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM and msg.param1 == 0:
                disarm = msg
        assert disarm is not None
        assert disarm.param2 == 21196      # ArduPilot force-disarm magic (disarms in flight)


def test_rtl_order_emits_set_mode_rtl(app_with_listener):
    # A verb order (RTL) on an airborne unit -> DO_SET_MODE with the ArduCopter RTL custom mode (6).
    with TestClient(app_with_listener) as client:
        tx = mavutil.mavlink_connection("udpout:127.0.0.1:14651", source_system=17)
        with client.websocket_connect("/ws") as ws:
            tx.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_QUADROTOR,
                mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
            )
            tx.mav.global_position_int_send(1, 446368000, -1240535000, 50000, 0, 0, 0, 0, 18000)
            while ws.receive_json().get("type") != "unit_telemetry":
                pass

            ws.send_json({"type": "order", "order": "launch", "sysids": [1], "params": {"alt": 30}})
            # Drive it airborne: report an altitude past the 95%-of-takeoff threshold.
            tx.mav.global_position_int_send(2, 446368000, -1240535000, 80000, 30000, 0, 0, 0, 18000)
            for _ in range(15):
                m = ws.receive_json()
                if m.get("type") == "order_status" and m.get("lifecycle") == "airborne":
                    break

            ws.send_json({"type": "order", "order": "rtl", "sysids": [1]})
            order = None
            for _ in range(10):
                m = ws.receive_json()
                if m.get("type") == "order_status" and m["sysid"] == 1:
                    order = m["order"]
                    if order == "rtl":
                        break
            assert order == "rtl"

        set_mode = None
        for _ in range(30):
            msg = tx.recv_match(type=["COMMAND_LONG"], blocking=True, timeout=2)
            if msg is None:
                break
            if msg.command == mavutil.mavlink.MAV_CMD_DO_SET_MODE and msg.param2 == 6:
                set_mode = msg
        assert set_mode is not None  # DO_SET_MODE to ArduCopter RTL (6)


def test_reconnecting_client_gets_in_flight_order_snapshot(app_with_listener):
    # PRD story 29: a client that connects (e.g. after a browser refresh) while a unit is already
    # airborne mid-order must immediately receive that unit's current telemetry + order_status, so
    # reloading the UI never strands an in-flight order. The executors are authoritative; the
    # backend replays a snapshot on connect and the frontend re-folds it.
    with TestClient(app_with_listener) as client:
        tx = mavutil.mavlink_connection("udpout:127.0.0.1:14651", source_system=17)
        with client.websocket_connect("/ws") as ws1:
            tx.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_QUADROTOR,
                mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
            )
            tx.mav.global_position_int_send(1, 446368000, -1240535000, 50000, 0, 0, 0, 0, 18000)
            while ws1.receive_json().get("type") != "unit_telemetry":
                pass

            # Launch, drive it airborne, then queue a waypoint chain so there is live order state.
            ws1.send_json({"type": "order", "order": "launch", "sysids": [1], "params": {"alt": 30}})
            tx.mav.global_position_int_send(2, 446368000, -1240535000, 80000, 30000, 0, 0, 0, 18000)
            for _ in range(15):
                m = ws1.receive_json()
                if m.get("type") == "order_status" and m.get("lifecycle") == "airborne":
                    break
            ws1.send_json(
                {"type": "order", "order": "chain_append", "sysids": [1],
                 "params": {"lat": 44.6, "lon": -124.0, "alt": 30}}
            )
            for _ in range(15):
                m = ws1.receive_json()
                if m.get("type") == "order_status" and len(m.get("chain") or []) == 1:
                    break

            # A second client connects — the "browser refresh". It must get the snapshot up front.
            with client.websocket_connect("/ws") as ws2:
                telemetry = None
                status = None
                for _ in range(10):
                    m = ws2.receive_json()
                    if m.get("type") == "unit_telemetry" and m["unit"]["sysid"] == 1:
                        telemetry = m
                    elif m.get("type") == "order_status" and m["sysid"] == 1:
                        status = m
                    if telemetry and status:
                        break

    assert telemetry is not None, "reconnecting client never received the unit's telemetry"
    assert telemetry["unit"]["sysid"] == 1
    assert telemetry["unit"]["lat"] == pytest.approx(44.6368, abs=1e-4)
    assert status is not None, "reconnecting client never received the unit's order_status"
    assert status["lifecycle"] == "airborne"
    assert status["order"] == "chain"
    assert len(status["chain"]) == 1


def test_registration_polls_perf_params_and_override_applies(app_with_listener):
    # Airframe recognition (Slice 19, ADR-0017): on registration the backend sends a *targeted*
    # PARAM_REQUEST_READ for the copter perf params — never a PARAM_REQUEST_LIST full dump — and an
    # inbound PARAM_VALUE for a polled param overrides the matching Profile field while footprint
    # stays authored. Exercised end-to-end through real UDP.
    import main as main_mod  # the reloaded module backing app_with_listener (1 unit on :14651)
    from profiles import profile_for

    with TestClient(app_with_listener) as client:
        with client.websocket_connect("/ws"):
            tx = mavutil.mavlink_connection("udpout:127.0.0.1:14651", source_system=17)
            # The default copter spawn class governs the poll set (no explicit spawn here).
            tx.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_QUADROTOR,
                mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
            )
            # Collect the param reads the backend sends back on registration.
            requested = []
            for _ in range(40):
                m = tx.recv_match(
                    type=["PARAM_REQUEST_READ", "PARAM_REQUEST_LIST"], blocking=True, timeout=2
                )
                if m is None:
                    break
                requested.append(m)

    # No full dump was ever requested; the copter perf params were read individually by name.
    assert all(r.get_type() == "PARAM_REQUEST_READ" for r in requested)
    names = set()
    for r in requested:
        pid = r.param_id
        if isinstance(pid, bytes):
            pid = pid.decode("ascii", "ignore")
        names.add(pid.rstrip("\x00"))
    assert {"WPNAV_SPEED", "WPNAV_ACCEL"} <= names

    # Now feed a PARAM_VALUE reply for a polled param and confirm the slot's effective profile is
    # overridden in the speed field while the authored footprint is untouched.
    authored = profile_for("copter")
    with TestClient(app_with_listener):
        tx = mavutil.mavlink_connection("udpout:127.0.0.1:14651", source_system=17)
        tx.mav.heartbeat_send(
            mavutil.mavlink.MAV_TYPE_QUADROTOR,
            mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
        )
        tx.mav.param_value_send(b"WPNAV_SPEED", 900.0, mavutil.mavlink.MAV_PARAM_TYPE_REAL32, 1, 0)
        # Give the listener a moment to fold the param in.
        eff = None
        for _ in range(50):
            eff = main_mod.profiles.effective(1, "copter")
            if eff.cruise_speed_mps != authored.cruise_speed_mps:
                break
            time.sleep(0.05)
    assert eff.cruise_speed_mps == 9.0          # 900 cm/s -> 9.0 m/s, overriding the authored 12.0
    assert eff.footprint_m == authored.footprint_m  # footprint has no param; stays authored


def test_waypoint_chain_advances_to_the_next_point_on_arrival(app_with_listener):
    # Queue two waypoints, then report arrival at the first -> the backend gotos the second.
    WP1_LAT, WP1_LON = 44.6000, -124.0000
    WP2_LAT, WP2_LON = 44.6000, -123.9950
    with TestClient(app_with_listener) as client:
        tx = mavutil.mavlink_connection("udpout:127.0.0.1:14651", source_system=17)
        with client.websocket_connect("/ws") as ws:
            tx.mav.heartbeat_send(
                mavutil.mavlink.MAV_TYPE_QUADROTOR,
                mavutil.mavlink.MAV_AUTOPILOT_ARDUPILOTMEGA, 0, 0, 0,
            )
            tx.mav.global_position_int_send(1, 446368000, -1240535000, 50000, 0, 0, 0, 0, 18000)
            while ws.receive_json().get("type") != "unit_telemetry":
                pass

            ws.send_json({"type": "order", "order": "launch", "sysids": [1], "params": {"alt": 30}})
            tx.mav.global_position_int_send(2, 446368000, -1240535000, 80000, 30000, 0, 0, 0, 18000)
            for _ in range(15):
                m = ws.receive_json()
                if m.get("type") == "order_status" and m.get("lifecycle") == "airborne":
                    break

            for lat, lon in ((WP1_LAT, WP1_LON), (WP2_LAT, WP2_LON)):
                ws.send_json(
                    {"type": "order", "order": "chain_append", "sysids": [1],
                     "params": {"lat": lat, "lon": lon, "alt": 30}}
                )
            # Wait until the WS reports a two-point chain queued.
            for _ in range(15):
                m = ws.receive_json()
                if m.get("type") == "order_status" and len(m.get("chain") or []) == 2:
                    break

            # Report the unit arrived at WP1 -> executor pops it and gotos WP2.
            tx.mav.global_position_int_send(
                3, int(WP1_LAT * 1e7), int(WP1_LON * 1e7), 80000, 30000, 0, 0, 0, 18000
            )
            chain_len = None
            for _ in range(15):
                m = ws.receive_json()
                if m.get("type") == "order_status" and m["sysid"] == 1:
                    chain_len = len(m.get("chain") or [])
                    if chain_len == 1:
                        break
            assert chain_len == 1  # WP1 consumed, WP2 remains

        # The vehicle should have received a goto for WP2 (the second, post-arrival target).
        wp2 = None
        for _ in range(40):
            msg = tx.recv_match(type=["SET_POSITION_TARGET_GLOBAL_INT"], blocking=True, timeout=2)
            if msg is None:
                break
            if abs(msg.lon_int - int(WP2_LON * 1e7)) < 1000:  # ~1e-4 deg tolerance
                wp2 = msg
        assert wp2 is not None
        assert abs(wp2.lat_int - int(WP2_LAT * 1e7)) < 1000


def test_mock_spawn_rebinds_slot_executor_to_vehicle_class(app_with_listener):
    # A build-and-drop spawn (ADR-0016) of a non-copter class must rebind the slot's pool executor to
    # that vehicle class, so its Launch choreography and verb semantics match the airframe
    # (Slices 16-18, ADR-0012/0019). The pool executor is built copter at startup; without the rebind
    # a mock-spawned quadplane would run copter choreography.
    import main

    with TestClient(app_with_listener) as client:
        with client.websocket_connect("/ws") as ws:
            ws.send_json({
                "type": "spawn", "vehicle_class": "quadplane",
                "lat": 44.6, "lon": -124.0, "terrain_msl_m": 50.0, "substrate": "mock",
            })
            # Wait until the spawned unit's executor surfaces (telemetry or status for the slot).
            for _ in range(20):
                m = ws.receive_json()
                if m.get("type") in ("unit_telemetry", "order_status"):
                    break

        assert main.executors[1].vehicle_class == "quadplane"
