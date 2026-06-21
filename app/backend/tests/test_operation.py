"""Operation base bootstrap (Slice 21b, ADR-0025).

An *operation* is a session anchored to a single *base of operation* — the origin that sim spawn
(ADR-0016), terrain seeding (ADR-0015), and infrastructure ingest (ADR-0021) all center on. The
base is established once, from the first connecting client's browser geolocation; later clients join
the existing operation and never move it. When geolocation is unavailable (denied / headless / CI),
the base falls back to a configured default. It is also explicitly overridable so dev, tests, and
visual-verify stay deterministic and never depend on real GPS. The manager below is pure logic — no
WebSocket, no FastAPI — so this whole policy is unit-tested here.
"""

import pytest

from operation import DEFAULT_BASE, Operation, OperationManager


def _mgr(**kw) -> OperationManager:
    return OperationManager(default_base=(44.6368, -124.0535), **kw)


def test_first_client_geolocation_sets_the_base():
    mgr = _mgr()
    assert not mgr.active
    op = mgr.establish((40.0, -105.0))
    assert isinstance(op, Operation)
    assert (op.base_lat, op.base_lon) == (40.0, -105.0)
    assert op.source == "geolocation"
    assert mgr.active
    assert mgr.current == op


def test_later_clients_join_and_do_not_move_the_base():
    mgr = _mgr()
    first = mgr.establish((40.0, -105.0))
    # a second client connects with its own (different) geolocation — it joins, base held
    joined = mgr.establish((10.0, 10.0))
    assert joined == first
    assert (mgr.current.base_lat, mgr.current.base_lon) == (40.0, -105.0)
    assert mgr.current.source == "geolocation"


def test_missing_geolocation_falls_back_to_configured_default():
    mgr = _mgr()
    op = mgr.establish(None)
    assert (op.base_lat, op.base_lon) == (44.6368, -124.0535)
    assert op.source == "default"


def test_invalid_geolocation_falls_back_to_default():
    mgr = _mgr()
    # out-of-range coords are not trusted (a bad/garbage fix never becomes the base)
    op = mgr.establish((999.0, 0.0))
    assert op.source == "default"
    assert (op.base_lat, op.base_lon) == (44.6368, -124.0535)


def test_config_override_pre_establishes_the_operation_ignoring_geolocation():
    # A configured override (env / deterministic dev+CI) means the operation is already active before
    # any client connects, and the first client's geolocation cannot move it.
    mgr = _mgr(override_base=(1.0, 2.0))
    assert mgr.active
    assert mgr.current.source == "override"
    op = mgr.establish((40.0, -105.0))
    assert (op.base_lat, op.base_lon) == (1.0, 2.0)
    assert op.source == "override"


def test_operator_override_moves_the_base_explicitly():
    mgr = _mgr()
    mgr.establish((40.0, -105.0))
    op = mgr.override(50.0, 6.0)
    assert (op.base_lat, op.base_lon) == (50.0, 6.0)
    assert op.source == "override"
    assert mgr.current == op


def test_establish_logs_the_source_used(caplog):
    mgr = _mgr()
    with caplog.at_level("INFO"):
        mgr.establish(None)
    assert any("default" in r.getMessage() for r in caplog.records)


def test_default_base_constant_matches_prior_fixed_location():
    # The historical fixed base (mock_drone BASE_LAT/LON, the Cesium camera home) is the fallback.
    assert DEFAULT_BASE == (44.6368, -124.0535)
