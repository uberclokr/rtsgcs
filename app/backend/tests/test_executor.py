"""Behavior of the per-unit order executor (ADR-0003): orders in, MAVLink + lifecycle out.

The executor calls a Commander with semantic methods (arm/set_mode_guided/takeoff/goto); tests
record those calls and feed scripted telemetry — no real MAVLink, no real time.
"""

from executor import OrderExecutor


class RecordingCommander:
    def __init__(self):
        self.calls = []

    def arm(self):
        self.calls.append(("arm",))

    def set_mode_guided(self):
        self.calls.append(("set_mode_guided",))

    def takeoff(self, alt):
        self.calls.append(("takeoff", alt))

    def goto(self, lat, lon, alt):
        self.calls.append(("goto", lat, lon, alt))

    def disarm(self, force=False):
        self.calls.append(("disarm", force))


def test_launch_grounded_copter_runs_choreography():
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd)
    assert ex.status()["lifecycle"] == "grounded"

    ex.submit({"order": "launch", "params": {"alt": 30}})

    assert cmd.calls == [("arm",), ("set_mode_guided",), ("takeoff", 30)]
    assert ex.status()["lifecycle"] == "launching"


def test_reaches_airborne_when_takeoff_altitude_attained():
    ex = OrderExecutor(RecordingCommander())
    ex.submit({"order": "launch", "params": {"alt": 30}})

    ex.on_telemetry({"relative_alt_m": 5.0})  # still climbing
    assert ex.status()["lifecycle"] == "launching"

    ex.on_telemetry({"relative_alt_m": 29.0})  # within 95% of 30 -> airborne
    assert ex.status()["lifecycle"] == "airborne"


def airborne(cmd):
    ex = OrderExecutor(cmd)
    ex.submit({"order": "launch", "params": {"alt": 30}})
    ex.on_telemetry({"relative_alt_m": 30.0})
    cmd.calls.clear()
    return ex


def test_move_airborne_unit_sends_goto():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "move", "params": {"lat": 44.6, "lon": -124.0, "alt": 30}})
    assert cmd.calls == [("goto", 44.6, -124.0, 30)]
    assert ex.status()["order"] == "move"


def test_move_grounded_unit_does_not_arm():
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd)
    ex.submit({"order": "move", "params": {"lat": 1.0, "lon": 2.0, "alt": 30}})
    assert cmd.calls == []  # no silent arm/takeoff
    assert ex.status()["lifecycle"] == "grounded"


def test_new_move_overrides_the_previous_one():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "move", "params": {"lat": 1.0, "lon": 1.0, "alt": 30}})
    ex.submit({"order": "move", "params": {"lat": 2.0, "lon": 2.0, "alt": 30}})
    assert cmd.calls[-1] == ("goto", 2.0, 2.0, 30)  # latest order wins


def test_disarm_force_disarms_an_airborne_unit_and_grounds_it():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "disarm", "sysids": [1]})
    assert cmd.calls == [("disarm", True)]  # forced — the crash reaction must disarm in flight
    assert ex.status()["lifecycle"] == "grounded"
    assert ex.status()["order"] is None
