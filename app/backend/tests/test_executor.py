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


# ── Waypoint chains (Slice 5): GUIDED-sequenced gotos, advancing on arrival (ADR-0008) ──

# Two waypoints ~roughly 200 m and 400 m east of a base point (lon offset; lat ~44.6).
WP1 = {"lat": 44.6000, "lon": -124.0000, "alt": 30}
WP2 = {"lat": 44.6000, "lon": -123.9950, "alt": 30}


def at(wp, alt=30.0):
    return {"lat": wp["lat"], "lon": wp["lon"], "relative_alt_m": alt}


def test_first_chain_append_flies_to_the_waypoint():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "chain_append", "params": WP1})
    assert cmd.calls == [("goto", WP1["lat"], WP1["lon"], 30)]
    assert ex.status()["order"] == "chain"
    assert ex.status()["chain"] == [WP1]


def test_second_append_queues_without_re_issuing_goto():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "chain_append", "params": WP1})
    cmd.calls.clear()
    ex.submit({"order": "chain_append", "params": WP2})
    assert cmd.calls == []  # still flying WP1; WP2 only queued
    assert ex.status()["chain"] == [WP1, WP2]


def test_chain_advances_to_next_waypoint_on_arrival():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "chain_append", "params": WP1})
    ex.submit({"order": "chain_append", "params": WP2})
    cmd.calls.clear()
    ex.on_telemetry(at(WP1))  # arrived at WP1 -> advance to WP2
    assert cmd.calls == [("goto", WP2["lat"], WP2["lon"], 30)]
    assert ex.status()["chain"] == [WP2]


def test_chain_completes_after_the_last_waypoint():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "chain_append", "params": WP1})
    ex.on_telemetry(at(WP1))  # arrived at the only waypoint
    assert ex.status()["order"] is None
    assert ex.status()["chain"] == []


def test_far_from_target_does_not_advance():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "chain_append", "params": WP1})
    ex.submit({"order": "chain_append", "params": WP2})
    cmd.calls.clear()
    ex.on_telemetry({"lat": 44.6, "lon": -124.05, "relative_alt_m": 30})  # ~4 km away
    assert cmd.calls == []
    assert ex.status()["chain"] == [WP1, WP2]


def test_plain_move_overrides_an_in_flight_chain():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "chain_append", "params": WP1})
    ex.submit({"order": "chain_append", "params": WP2})
    cmd.calls.clear()
    ex.submit({"order": "move", "params": {"lat": 44.7, "lon": -124.1, "alt": 30}})
    assert cmd.calls == [("goto", 44.7, -124.1, 30)]
    assert ex.status()["order"] == "move"
    assert ex.status()["chain"] == []  # chain discarded


def test_chain_append_is_ignored_while_grounded():
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd)
    ex.submit({"order": "chain_append", "params": WP1})
    assert cmd.calls == []
    assert ex.status()["chain"] == []


# ── Layered transit Move (Slice 20, ADR-0018): climb-to-layer -> hold -> descend-into-cell ──


def test_layered_move_climbs_to_layer_before_translating():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    # arrival cell at alt 30, but transit holds layer 70 across the move.
    ex.submit({"order": "move", "params": {"lat": 44.6, "lon": -124.0, "alt": 30, "layer": 70}})
    # First leg flies to the cell horizontally but at the transit layer altitude.
    assert cmd.calls == [("goto", 44.6, -124.0, 70)]
    assert ex.status()["order"] == "move"


def test_layered_move_descends_into_cell_on_arrival():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "move", "params": {"lat": 44.6, "lon": -124.0, "alt": 30, "layer": 70}})
    cmd.calls.clear()
    # reached the cell horizontally while still up at the layer -> descend into the cell.
    ex.on_telemetry({"lat": 44.6, "lon": -124.0, "relative_alt_m": 70.0})
    assert cmd.calls == [("goto", 44.6, -124.0, 30)]


def test_layered_move_completes_after_descent():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "move", "params": {"lat": 44.6, "lon": -124.0, "alt": 30, "layer": 70}})
    ex.on_telemetry({"lat": 44.6, "lon": -124.0, "relative_alt_m": 70.0})  # arrive -> descend
    ex.on_telemetry({"lat": 44.6, "lon": -124.0, "relative_alt_m": 30.0})  # settled in cell
    assert ex.status()["order"] is None
    assert ex.status()["chain"] == []


def test_layered_move_holds_layer_until_arrival():
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "move", "params": {"lat": 44.6, "lon": -124.0, "alt": 30, "layer": 70}})
    cmd.calls.clear()
    # mid-transit, still far from the cell -> no descent issued yet (layer held).
    ex.on_telemetry({"lat": 44.6, "lon": -124.05, "relative_alt_m": 70.0})
    assert cmd.calls == []


def test_plain_move_without_layer_is_unchanged():
    # A single-unit Move (no layer) still sends one plain goto to the target alt.
    cmd = RecordingCommander()
    ex = airborne(cmd)
    ex.submit({"order": "move", "params": {"lat": 44.6, "lon": -124.0, "alt": 30}})
    assert cmd.calls == [("goto", 44.6, -124.0, 30)]
    assert ex.status()["chain"] == []
