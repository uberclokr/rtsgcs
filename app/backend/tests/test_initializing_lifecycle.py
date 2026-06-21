"""The Initializing lifecycle state (ADR-0015, Slice 10).

A SITL unit takes ~30-60 s to initialize its EKF before it has a valid fix. The executor surfaces an
`INITIALIZING` lifecycle until the first telemetry arrives, then settles to grounded (or airborne for
an in-flight spawn). Mock units boot already-fixed, so they start grounded and are unaffected.
"""

from executor import AIRBORNE, GROUNDED, INITIALIZING, OrderExecutor


class FakeCommander:
    def __init__(self):
        self.calls = []

    def __getattr__(self, name):
        def rec(*a, **k):
            self.calls.append((name, a, k))
        return rec


def test_mock_unit_starts_grounded():
    ex = OrderExecutor(FakeCommander())
    assert ex.lifecycle == GROUNDED


def test_sitl_unit_starts_initializing():
    ex = OrderExecutor(FakeCommander(), initializing=True)
    assert ex.lifecycle == INITIALIZING


def test_initializing_clears_to_grounded_on_first_ground_fix():
    ex = OrderExecutor(FakeCommander(), initializing=True)
    ex.on_telemetry({"lat": 44.6, "lon": -124.0, "relative_alt_m": 0.0})
    assert ex.lifecycle == GROUNDED


def test_initializing_clears_to_airborne_when_first_fix_is_already_aloft():
    # An in-flight SITL spawn boots already climbing; once it reports altitude it's airborne, not
    # grounded — the launch choreography that put it there runs separately.
    ex = OrderExecutor(FakeCommander(), initializing=True)
    ex.on_telemetry({"lat": 44.6, "lon": -124.0, "relative_alt_m": 40.0})
    assert ex.lifecycle == AIRBORNE


def test_initializing_unit_ignores_orders_until_ready():
    # No silent commands while the EKF is still spinning up.
    cmd = FakeCommander()
    ex = OrderExecutor(cmd, initializing=True)
    ex.submit({"order": "launch", "params": {"alt": 30}})
    assert ex.lifecycle == INITIALIZING
    assert cmd.calls == []
