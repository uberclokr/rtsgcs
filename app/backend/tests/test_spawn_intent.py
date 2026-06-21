"""Build-and-drop spawn/despawn over /ws, end-to-end through the orchestrator + mock driver.

A `spawn` intent carrying a vehicle class, lat/lon, and the frontend-sampled terrain height drops a
disarmed ground unit whose telemetry then streams to /ws (ADR-0016, ADR-0015). A `despawn` intent
frees the slot. The backend boots with an empty pool (build-and-drop is now how units appear).
"""

import importlib

import pytest
from fastapi.testclient import TestClient


@pytest.fixture
def app(monkeypatch):
    monkeypatch.setenv("NUM_DRONES", "2")
    monkeypatch.setenv("UDP_BASE_PORT", "14671")
    import main

    importlib.reload(main)
    return main.app


def test_backend_boots_with_no_units_until_spawned(app):
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.send_json({"type": "spawn", "vehicle_class": "copter",
                          "lat": 44.65, "lon": -124.05, "terrain_msl_m": 77.0})
            unit = None
            for _ in range(40):
                m = ws.receive_json()
                if m.get("type") == "unit_telemetry":
                    unit = m["unit"]
                    break
    assert unit is not None, "spawn never produced a unit on /ws"
    assert unit["is_sim"] is True
    assert unit["relative_alt_m"] == pytest.approx(0.0, abs=0.5)  # ground spawn, disarmed
    # MSL seeded from the frontend terrain sample (ADR-0015).
    assert unit["msl_m"] == pytest.approx(77.0, abs=2.0)


def test_inflight_spawn_starts_armed_at_altitude_holding(app):
    """A hold-drag in-flight spawn (Slice 9, ADR-0016) drops a unit already aloft, armed and holding
    position: its telemetry reports the requested rel_alt and an MSL of terrain + that AGL, and the
    unit does not drift off the drop point (it holds, copters and fixed-wing alike)."""
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.send_json({"type": "spawn", "vehicle_class": "copter",
                          "lat": 44.65, "lon": -124.05, "terrain_msl_m": 50.0,
                          "rel_alt_m": 80.0, "armed": True})
            last = None
            for _ in range(60):
                m = ws.receive_json()
                if m.get("type") == "unit_telemetry":
                    last = m["unit"]
            assert last is not None, "in-flight spawn never produced a unit on /ws"
            # Already at the requested AGL (no ground takeoff), MSL = terrain + AGL (ADR-0015).
            assert last["relative_alt_m"] == pytest.approx(80.0, abs=1.0)
            assert last["msl_m"] == pytest.approx(130.0, abs=1.0)
            # Holding: stays over the drop point rather than drifting away.
            assert last["lat"] == pytest.approx(44.65, abs=1e-4)
            assert last["lon"] == pytest.approx(-124.05, abs=1e-4)


def test_ground_spawn_stays_disarmed_at_zero_alt(app):
    """A plain tap (no rel_alt/armed) stays a grounded, disarmed unit at rel_alt 0 — and so never
    clears the surface, the precondition the frontend crash-disarm needs to fire (ADR-0005)."""
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.send_json({"type": "spawn", "vehicle_class": "copter",
                          "lat": 44.65, "lon": -124.05, "terrain_msl_m": 50.0})
            last = None
            for _ in range(40):
                m = ws.receive_json()
                if m.get("type") == "unit_telemetry":
                    last = m["unit"]
            assert last is not None
            assert last["relative_alt_m"] == pytest.approx(0.0, abs=0.5)
            assert last["msl_m"] == pytest.approx(50.0, abs=1.0)


def test_despawn_frees_the_slot(app):
    with TestClient(app) as client:
        with client.websocket_connect("/ws") as ws:
            # Fill the 2-slot pool.
            for _ in range(2):
                ws.send_json({"type": "spawn", "vehicle_class": "copter",
                              "lat": 44.65, "lon": -124.05, "terrain_msl_m": 50.0})
            seen = set()
            for _ in range(80):
                m = ws.receive_json()
                if m.get("type") == "unit_telemetry":
                    seen.add(m["unit"]["sysid"])
                if len(seen) == 2:
                    break
            assert len(seen) == 2, "both pool slots should have spawned"

            # Despawn one; the next spawn must reuse a freed slot rather than fail.
            freed = sorted(seen)[0]
            ws.send_json({"type": "despawn", "sysids": [freed]})
            ws.send_json({"type": "spawn", "vehicle_class": "copter",
                          "lat": 44.66, "lon": -124.06, "terrain_msl_m": 50.0})
            reused = False
            for _ in range(80):
                m = ws.receive_json()
                if m.get("type") == "unit_telemetry" and m["unit"]["sysid"] == freed:
                    reused = True
                    break
            assert reused, "despawn did not free the slot for re-spawn"
