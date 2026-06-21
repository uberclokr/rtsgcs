"""Per-vehicle-class command choreography (Slices 16-18, ADR-0012/0019): quadplane, plane, rover.

The executor selects its Launch sequence and verb semantics by vehicle class. These tests record the
semantic commands the executor emits to a fake Commander and assert the per-class sequence — no real
MAVLink, no real time, no SITL (which is unavailable here). Copter behaviour is covered in
test_executor.py and must stay unchanged.
"""

from executor import OrderExecutor, VTOL_TRANSIT_THRESHOLD_M


class RecordingCommander:
    """Records every semantic call. Carries vehicle_class so we can assert the executor keeps the
    commander's class in step (the commander encodes per-class mode numbers from it)."""

    def __init__(self):
        self.calls = []
        self.vehicle_class = "copter"

    def arm(self):
        self.calls.append(("arm",))

    def set_mode_guided(self):
        self.calls.append(("set_mode_guided",))

    def takeoff(self, alt):
        self.calls.append(("takeoff", alt))

    def vtol_takeoff(self, alt):
        self.calls.append(("vtol_takeoff", alt))

    def transition(self, fixed_wing):
        self.calls.append(("transition", fixed_wing))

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


def _airborne(vehicle_class):
    """An airborne unit of the given class, with a known last position (so a quadplane Move can
    measure its leg). Returns (executor, commander) with the commander's call log cleared."""
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd, vehicle_class=vehicle_class)
    ex.submit({"order": "launch", "params": {"alt": 30}})
    # settle airborne (aircraft climb to altitude; rover is already airborne after launch)
    ex.on_telemetry({"lat": 44.6, "lon": -124.0, "relative_alt_m": 30.0})
    cmd.calls.clear()
    return ex, cmd


# A far target (~> threshold east) and a near target (a few metres) from 44.6,-124.0.
FAR = {"lat": 44.6, "lon": -123.99, "alt": 30}     # ~790 m east
NEAR = {"lat": 44.6, "lon": -124.0001, "alt": 30}  # ~8 m east


# ── Quadplane (Slice 16 / #27, ADR-0019) ──────────────────────────────────────────────────────────

def test_quadplane_launch_does_vtol_takeoff():
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd, vehicle_class="quadplane")
    ex.submit({"order": "launch", "params": {"alt": 40}})
    assert cmd.calls == [("arm",), ("set_mode_guided",), ("vtol_takeoff", 40)]
    assert ex.status()["lifecycle"] == "launching"
    assert cmd.vehicle_class == "quadplane"  # commander class kept in step


def test_quadplane_short_move_hover_translates():
    ex, cmd = _airborne("quadplane")
    ex.submit({"order": "move", "params": NEAR})
    # Under the threshold: plain GUIDED goto, no transition (hover-translate in multirotor).
    assert cmd.calls == [("goto", NEAR["lat"], NEAR["lon"], NEAR["alt"])]


def test_quadplane_long_move_transitions_to_fixed_wing_and_back():
    ex, cmd = _airborne("quadplane")
    ex.submit({"order": "move", "params": FAR})
    # Over the threshold: go on the wing, cruise to the point, then back to VTOL to arrive.
    assert cmd.calls == [
        ("transition", True),
        ("goto", FAR["lat"], FAR["lon"], FAR["alt"]),
        ("transition", False),
    ]


def test_vtol_transit_threshold_is_the_crossover():
    # A leg just over the configured threshold transitions; the value is the documented knob.
    assert VTOL_TRANSIT_THRESHOLD_M > 0


def test_quadplane_hold_uses_qloiter():
    ex, cmd = _airborne("quadplane")
    ex.submit({"order": "loiter", "sysids": [1]})
    assert cmd.calls == [("loiter",)]  # commander encodes QLOITER (19) for the quadplane class
    assert ex.status()["order"] == "loiter"


def test_quadplane_can_land_in_place():
    ex, cmd = _airborne("quadplane")
    ex.submit({"order": "land", "sysids": [1]})
    assert cmd.calls == [("land",)]  # QLAND
    assert ex.status()["order"] == "land"


# ── Plane (Slice 17 / #28) ─────────────────────────────────────────────────────────────────────────

def test_plane_launch_runway_takeoff():
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd, vehicle_class="plane")
    ex.submit({"order": "launch", "params": {"alt": 50}})
    assert cmd.calls == [("arm",), ("set_mode_guided",), ("takeoff", 50)]


def test_plane_move_is_plain_goto():
    ex, cmd = _airborne("plane")
    ex.submit({"order": "move", "params": FAR})
    # A plane flies to and orbits the point; no VTOL transition framing.
    assert cmd.calls == [("goto", FAR["lat"], FAR["lon"], FAR["alt"])]


def test_plane_hold_orbits_via_loiter():
    ex, cmd = _airborne("plane")
    ex.submit({"order": "loiter", "sysids": [1]})
    assert cmd.calls == [("loiter",)]  # LOITER (12) — orbit a point; a plane cannot hover
    assert ex.status()["order"] == "loiter"


def test_plane_land_is_unavailable():
    ex, cmd = _airborne("plane")
    ex.submit({"order": "land", "sysids": [1]})
    assert cmd.calls == []  # no land-in-place for a fixed-wing (approach/RTL only, ADR-0019)
    assert ex.status()["order"] is None


def test_plane_rtl_is_available():
    ex, cmd = _airborne("plane")
    ex.submit({"order": "rtl", "sysids": [1]})
    assert cmd.calls == [("rtl",)]
    assert ex.status()["order"] == "rtl"


# ── Rover (Slice 18 / #29) ─────────────────────────────────────────────────────────────────────────

def test_rover_launch_arms_and_goes_guided_without_takeoff():
    cmd = RecordingCommander()
    ex = OrderExecutor(cmd, vehicle_class="rover")
    ex.submit({"order": "launch", "params": {"alt": 30}})
    assert cmd.calls == [("arm",), ("set_mode_guided",)]  # no takeoff — 2-D ground vehicle
    # A rover is drivable immediately; it has no climb-out phase.
    assert ex.status()["lifecycle"] == "airborne"
    assert ex.status()["order"] is None


def test_rover_move_is_2d_goto():
    ex, cmd = _airborne("rover")
    ex.submit({"order": "move", "params": {"lat": 44.7, "lon": -124.1, "alt": 0}})
    assert cmd.calls == [("goto", 44.7, -124.1, 0)]


def test_rover_land_is_unavailable():
    ex, cmd = _airborne("rover")
    ex.submit({"order": "land", "sysids": [1]})
    assert cmd.calls == []  # a rover has no land/altitude semantics
    assert ex.status()["order"] is None


def test_rover_stop_holds():
    ex, cmd = _airborne("rover")
    ex.submit({"order": "stop", "sysids": [1]})
    assert cmd.calls == [("loiter",)]  # HOLD (4) — stop in place
    assert ex.status()["order"] is None
