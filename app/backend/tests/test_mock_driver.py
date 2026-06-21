"""The mock substrate driver over the real UDP loopback (ADR-0014, ADR-0016).

MockDriver runs an in-process asyncio task per spawned unit that emits HEARTBEAT +
GLOBAL_POSITION_INT on udpout:127.0.0.1:(UDP_BASE_PORT+slot-1) — i.e. loopback into the backend's
existing udpin listener — and reads commands back. We bind a udpin socket here to stand in for that
listener and assert the unit reports at ground level, disarmed, with its MSL seeded from the spawn's
terrain sample. Despawn must stop the telemetry.
"""

import asyncio

import pytest
from pymavlink import mavutil

from drivers import MockDriver
from orchestrator import SpawnSpec


async def _recv_telemetry(conn, timeout=3.0):
    """Pull the next HEARTBEAT and GLOBAL_POSITION_INT the mock unit emits to our listener."""
    hb = None
    gpi = None
    loop = asyncio.get_event_loop()
    deadline = loop.time() + timeout
    while loop.time() < deadline and not (hb and gpi):
        msg = await asyncio.to_thread(conn.recv_match, blocking=True, timeout=0.5)
        if msg is None:
            continue
        t = msg.get_type()
        if t == "HEARTBEAT":
            hb = msg
        elif t == "GLOBAL_POSITION_INT":
            gpi = msg
    return hb, gpi


@pytest.fixture
def listener_port():
    return 14721  # private range, away from dev/SITL/visual-check


async def test_mock_unit_reports_at_ground_level_disarmed_with_seeded_msl(listener_port):
    # Stand in for the backend's udpin listener on slot 1's port.
    rx = mavutil.mavlink_connection(f"udpin:127.0.0.1:{listener_port}")
    driver = MockDriver(udp_base_port=listener_port)  # slot 1 -> listener_port + 0
    spec = SpawnSpec(vehicle_class="copter", lat=44.7, lon=-124.1, terrain_msl_m=88.0)

    await driver.spawn(1, spec)
    try:
        hb, gpi = await _recv_telemetry(rx)
        assert hb is not None, "mock unit never sent a HEARTBEAT"
        assert gpi is not None, "mock unit never sent a position"
        assert gpi.relative_alt == 0  # grounded: rel_alt 0
        # MSL seeded from the terrain sample (mm), not a hardcoded base altitude.
        assert gpi.alt == pytest.approx(int(88.0 * 1000), abs=2000)
        assert gpi.lat == pytest.approx(int(44.7 * 1e7), abs=2000)
    finally:
        await driver.despawn(1)
        rx.close()


async def test_inflight_spawn_starts_aloft_and_holds(listener_port):
    # Hold-drag in-flight spawn (Slice 9): a spec carrying rel_alt_m/armed drops the unit already at
    # altitude, holding the drop point (no climb choreography, no horizontal drift).
    rx = mavutil.mavlink_connection(f"udpin:127.0.0.1:{listener_port}")
    driver = MockDriver(udp_base_port=listener_port)
    spec = SpawnSpec(vehicle_class="copter", lat=44.7, lon=-124.1, terrain_msl_m=88.0,
                     rel_alt_m=80.0, armed=True)

    await driver.spawn(1, spec)
    try:
        # Let a few ticks pass to prove it holds rather than climbs/drifts toward 0.
        await asyncio.sleep(0.8)
        hb, gpi = await _recv_telemetry(rx)
        assert gpi is not None, "in-flight mock unit never sent a position"
        assert gpi.relative_alt == pytest.approx(int(80.0 * 1000), abs=2000)  # ~80 m AGL, held
        assert gpi.alt == pytest.approx(int((88.0 + 80.0) * 1000), abs=3000)  # MSL = terrain + AGL
        assert gpi.lat == pytest.approx(int(44.7 * 1e7), abs=2000)  # held over the drop point
    finally:
        await driver.despawn(1)
        rx.close()


async def test_despawn_stops_the_telemetry(listener_port):
    rx = mavutil.mavlink_connection(f"udpin:127.0.0.1:{listener_port}")
    driver = MockDriver(udp_base_port=listener_port)
    spec = SpawnSpec(vehicle_class="copter", lat=44.7, lon=-124.1, terrain_msl_m=50.0)

    await driver.spawn(1, spec)
    hb, gpi = await _recv_telemetry(rx)
    assert gpi is not None

    await driver.despawn(1)
    # Drain whatever is already in flight, then confirm no fresh telemetry arrives.
    await asyncio.sleep(0.6)
    while await asyncio.to_thread(rx.recv_match, blocking=False) is not None:
        pass
    quiet, _ = await _recv_telemetry(rx, timeout=1.0)
    assert quiet is None, "telemetry kept arriving after despawn"
    rx.close()


async def test_mock_unit_emits_attitude(listener_port):
    # ADR-0024: the mock substrate emits ATTITUDE so the GCS can show roll/pitch, not just heading.
    rx = mavutil.mavlink_connection(f"udpin:127.0.0.1:{listener_port}")
    driver = MockDriver(udp_base_port=listener_port)
    spec = SpawnSpec(vehicle_class="copter", lat=44.7, lon=-124.1, terrain_msl_m=50.0)

    await driver.spawn(1, spec)
    try:
        att = None
        loop = asyncio.get_event_loop()
        deadline = loop.time() + 3.0
        while loop.time() < deadline and att is None:
            msg = await asyncio.to_thread(rx.recv_match, type="ATTITUDE", blocking=True, timeout=0.5)
            if msg is not None:
                att = msg
        assert att is not None, "mock unit never sent ATTITUDE"
        # A grounded, stationary copter sits roughly level.
        assert abs(att.roll) < 0.2
        assert abs(att.pitch) < 0.2
    finally:
        await driver.despawn(1)
        rx.close()


async def test_mock_heartbeat_type_follows_vehicle_class(listener_port):
    # A fixed-wing spawn reports a FIXED_WING heartbeat so the glyph renders as a dart, not a copter.
    rx = mavutil.mavlink_connection(f"udpin:127.0.0.1:{listener_port}")
    driver = MockDriver(udp_base_port=listener_port)
    spec = SpawnSpec(vehicle_class="plane", lat=44.7, lon=-124.1, terrain_msl_m=50.0)

    await driver.spawn(1, spec)
    try:
        hb, _ = await _recv_telemetry(rx)
        assert hb is not None
        assert hb.type == mavutil.mavlink.MAV_TYPE_FIXED_WING
    finally:
        await driver.despawn(1)
        rx.close()


async def test_spawned_unit_obeys_arm_and_climbs_on_takeoff(listener_port):
    # The folded MockUnit flight logic still works: a takeoff command makes it arm and climb, so the
    # order executor's Launch choreography drives the mock just as the retired mock_drone.py did.
    rx = mavutil.mavlink_connection(f"udpin:127.0.0.1:{listener_port}", source_system=200)
    driver = MockDriver(udp_base_port=listener_port)
    spec = SpawnSpec(vehicle_class="copter", lat=44.7, lon=-124.1, terrain_msl_m=50.0)

    await driver.spawn(1, spec)
    try:
        hb, _ = await _recv_telemetry(rx)
        target = hb.get_srcSystem()
        # Send a TAKEOFF to 30 m back to the unit.
        rx.mav.command_long_send(
            target, 1, mavutil.mavlink.MAV_CMD_NAV_TAKEOFF, 0, 0, 0, 0, 0, 0, 0, 30,
        )
        # Within a few seconds it should be climbing (rel_alt rising above 0).
        climbed = False
        loop = asyncio.get_event_loop()
        deadline = loop.time() + 4.0
        while loop.time() < deadline and not climbed:
            msg = await asyncio.to_thread(rx.recv_match, type="GLOBAL_POSITION_INT", blocking=True, timeout=0.5)
            if msg is not None and msg.relative_alt > 1000:  # >1 m AGL
                climbed = True
        assert climbed, "mock unit did not climb after takeoff"
    finally:
        await driver.despawn(1)
        rx.close()
