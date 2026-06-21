"""In-process behavior of size-aware group Moves (Slice 20, ADR-0018).

`handle_order` expands a group Move into footprint-scaled grid cells with a distinct transit
altitude layer per unit (climb-hold-descend); a single-unit Move stays a plain goto. We drive
`main.handle_order` directly against stub executors that just record the orders they receive — no
MAVLink, no WebSocket transport (broadcast is a no-op here).
"""

import asyncio
import importlib

import pytest


class _StubExecutor:
    def __init__(self):
        self.submitted = []

    def submit(self, order):
        self.submitted.append(order)

    def status(self):
        return {"lifecycle": "airborne", "order": "move", "chain": []}


@pytest.fixture
def main_mod():
    import main
    importlib.reload(main)
    return main


def _seed(main, sysids, *, classes=None):
    """Populate module state: a position, spawn class, and stub executor per sysid."""
    classes = classes or {}
    stubs = {}
    main.positions.clear()
    main.spawn_classes.clear()
    main.executors.clear()
    for s in sysids:
        main.positions[s] = (44.0, -124.0)
        main.spawn_classes[s] = classes.get(s, "copter")
        stubs[s] = _StubExecutor()
        main.executors[s] = stubs[s]

    async def _noop(_msg):
        return None

    main.manager.broadcast = _noop  # avoid touching real WebSocket clients
    return stubs


def _run(coro):
    return asyncio.run(coro)


def test_group_move_assigns_distinct_transit_layers(main_mod):
    stubs = _seed(main_mod, [1, 2, 3, 4])
    _run(main_mod.handle_order({
        "order": "move", "sysids": [1, 2, 3, 4],
        "params": {"lat": 44.6, "lon": -124.0, "alt": 30},
    }))
    layers = [stubs[s].submitted[0]["params"]["layer"] for s in [1, 2, 3, 4]]
    assert len(set(layers)) == 4  # every unit on its own transit layer
    # Every unit climbs to a layer at or above the arrival altitude before translating.
    assert all(L >= 30 for L in layers)


def test_group_move_cells_carry_arrival_altitude_below_layer(main_mod):
    stubs = _seed(main_mod, [1, 2, 3, 4])
    _run(main_mod.handle_order({
        "order": "move", "sysids": [1, 2, 3, 4],
        "params": {"lat": 44.6, "lon": -124.0, "alt": 30},
    }))
    for s in [1, 2, 3, 4]:
        p = stubs[s].submitted[0]["params"]
        # climb-hold-descend: the held transit layer is above the cell's arrival altitude.
        assert p["layer"] > p["alt"] or p["layer"] == p["alt"]


def test_single_unit_move_has_no_layer(main_mod):
    stubs = _seed(main_mod, [1])
    _run(main_mod.handle_order({
        "order": "move", "sysids": [1],
        "params": {"lat": 44.6, "lon": -124.0, "alt": 30},
    }))
    p = stubs[1].submitted[0]["params"]
    assert "layer" not in p  # a lone unit translates at its arrival altitude — no layering


def test_larger_airframes_widen_the_group_grid(main_mod):
    # A group of planes (footprint 3.5) spreads wider than a group of copters (1.5).
    copters = _seed(main_mod, [1, 2, 3, 4])
    _run(main_mod.handle_order({
        "order": "move", "sysids": [1, 2, 3, 4],
        "params": {"lat": 44.6, "lon": -124.0, "alt": 30},
    }))
    copter_lons = [copters[s].submitted[0]["params"]["lon"] for s in [1, 2, 3, 4]]

    planes = _seed(main_mod, [1, 2, 3, 4], classes={s: "plane" for s in [1, 2, 3, 4]})
    _run(main_mod.handle_order({
        "order": "move", "sysids": [1, 2, 3, 4],
        "params": {"lat": 44.6, "lon": -124.0, "alt": 30},
    }))
    plane_lons = [planes[s].submitted[0]["params"]["lon"] for s in [1, 2, 3, 4]]

    spread = lambda xs: max(xs) - min(xs)
    assert spread(plane_lons) > spread(copter_lons)
