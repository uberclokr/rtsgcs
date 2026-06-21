"""Operation base handshake over /ws (Slice 21b, ADR-0025).

A connecting client offers its browser geolocation via a `join_operation` intent; the first one
establishes the operation base, later clients join and the base is held. A configured override
pre-establishes the base deterministically (the dev/CI/visual-verify path). The pure policy lives in
test_operation; this proves the WebSocket edge in main.py wires it up.
"""

import importlib

import pytest
from fastapi.testclient import TestClient


def _reload_main(monkeypatch, **env):
    monkeypatch.setenv("NUM_DRONES", "2")
    monkeypatch.setenv("UDP_BASE_PORT", "14691")
    for k, v in env.items():
        monkeypatch.setenv(k, v)
    import main

    importlib.reload(main)
    return main


def _first_operation(ws):
    for _ in range(20):
        m = ws.receive_json()
        if m.get("type") == "operation":
            return m
    raise AssertionError("no operation message on /ws")


def test_first_client_geolocation_establishes_the_base(monkeypatch):
    main = _reload_main(monkeypatch)
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.send_json({"type": "join_operation", "lat": 40.0, "lon": -105.0})
            op = _first_operation(ws)
    assert op["base"] == {"lat": 40.0, "lon": -105.0}
    assert op["source"] == "geolocation"


def test_denied_geolocation_falls_back_to_default(monkeypatch):
    main = _reload_main(monkeypatch)
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws") as ws:
            ws.send_json({"type": "join_operation", "lat": None, "lon": None})
            op = _first_operation(ws)
    assert op["source"] == "default"
    assert op["base"] == {"lat": 44.6368, "lon": -124.0535}


def test_configured_override_is_sent_on_connect_and_holds(monkeypatch):
    # An override pre-establishes the operation; the base is delivered in the connect snapshot and a
    # client's own geolocation cannot move it.
    main = _reload_main(monkeypatch, OPERATION_BASE_LAT="1.5", OPERATION_BASE_LON="2.5")
    with TestClient(main.app) as client:
        with client.websocket_connect("/ws") as ws:
            snap = _first_operation(ws)  # arrives without us sending anything (override active)
            assert snap["base"] == {"lat": 1.5, "lon": 2.5}
            assert snap["source"] == "override"
            ws.send_json({"type": "join_operation", "lat": 40.0, "lon": -105.0})
            reply = _first_operation(ws)
    assert reply["base"] == {"lat": 1.5, "lon": 2.5}  # geolocation ignored, base held
    assert reply["source"] == "override"
