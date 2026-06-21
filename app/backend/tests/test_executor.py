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

    def loiter(self):
        self.calls.append(("loiter",))

    def rtl(self):
        self.calls.append(("rtl",))

    def land(self):
        self.calls.append(("land",))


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


def test_stop_loiters_and_cancels_the_active_order():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "move", "params": {"lat": 1.0, "lon": 1.0, "alt": 30}})
    cmd.calls.clear()
    ex.submit({"order": "stop", "sysids": [1]})
    assert cmd.calls == [("loiter",)]      # cancel + hold in place
    assert ex.status()["lifecycle"] == "airborne"
    assert ex.status()["order"] is None    # the move is cancelled


def test_loiter_holds_with_an_explicit_order():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "loiter", "sysids": [1]})
    assert cmd.calls == [("loiter",)]
    assert ex.status()["order"] == "loiter"


def test_rtl_sets_rtl_order():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "rtl", "sysids": [1]})
    assert cmd.calls == [("rtl",)]
    assert ex.status()["order"] == "rtl"


def test_land_sets_land_order():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "land", "sysids": [1]})
    assert cmd.calls == [("land",)]
    assert ex.status()["order"] == "land"


def test_verbs_do_not_act_on_a_grounded_unit():
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd)
    for verb in ("stop", "loiter", "rtl", "land"):
        ex.submit({"order": verb, "sysids": [1]})
    assert cmd.calls == []  # nothing to stop/land when it never left the ground


def test_landing_completes_to_grounded_when_it_touches_down():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "land", "sysids": [1]})
    ex.on_telemetry({"relative_alt_m": 10.0})  # still descending
    assert ex.status()["lifecycle"] == "airborne"
    ex.on_telemetry({"relative_alt_m": 0.3})   # on the ground
    assert ex.status()["lifecycle"] == "grounded"
    assert ex.status()["order"] is None
