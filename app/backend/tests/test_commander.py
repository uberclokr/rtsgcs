"""MavCommander per-class MAVLink encoding (Slices 16-18): the verified custom-mode numbers per
vehicle class (CLAUDE.md "Flight-mode numbers"; reference main.py guided/loiter). A fake connection
records the raw command_long_send so we can assert the exact mode number a verb encodes to.
"""

from pymavlink import mavutil

from commander import MavCommander

DO_SET_MODE = mavutil.mavlink.MAV_CMD_DO_SET_MODE
NAV_VTOL_TAKEOFF = mavutil.mavlink.MAV_CMD_NAV_VTOL_TAKEOFF
NAV_TAKEOFF = mavutil.mavlink.MAV_CMD_NAV_TAKEOFF
DO_VTOL_TRANSITION = mavutil.mavlink.MAV_CMD_DO_VTOL_TRANSITION


class _FakeMav:
    def __init__(self):
        self.cmds = []  # (command, param1..param7)
        self.pos = []

    def command_long_send(self, target, comp, command, conf, p1, p2, p3, p4, p5, p6, p7):
        self.cmds.append((command, p1, p2, p3, p4, p5, p6, p7))

    def set_position_target_global_int_send(self, *a):
        self.pos.append(a)


class _FakeConn:
    def __init__(self):
        self.mav = _FakeMav()


class _Registry:
    def target_system(self, slot):
        return slot


def _cmd(vehicle_class):
    conn = _FakeConn()
    return MavCommander(conn, 1, _Registry(), vehicle_class=vehicle_class), conn


def _set_mode_number(conn):
    """The custom-mode number of the last DO_SET_MODE (param2)."""
    for command, p1, p2, *_ in reversed(conn.mav.cmds):
        if command == DO_SET_MODE:
            return p2
    raise AssertionError("no DO_SET_MODE sent")


# ── Copter (unchanged baseline) ────────────────────────────────────────────────────────────────────

def test_copter_mode_numbers():
    c, conn = _cmd("copter")
    c.set_mode_guided(); assert _set_mode_number(conn) == 4
    c.loiter();          assert _set_mode_number(conn) == 5
    c.rtl();             assert _set_mode_number(conn) == 6
    c.land();            assert _set_mode_number(conn) == 9


# ── Plane (GUIDED=15 / LOITER=12 / RTL=11; no land mode) ───────────────────────────────────────────

def test_plane_mode_numbers():
    c, conn = _cmd("plane")
    c.set_mode_guided(); assert _set_mode_number(conn) == 15
    c.loiter();          assert _set_mode_number(conn) == 12
    c.rtl();             assert _set_mode_number(conn) == 11


# ── QuadPlane (GUIDED=15 / QLOITER=19 / QLAND=20 / QRTL=21 + VTOL takeoff + transition) ─────────────

def test_quadplane_mode_numbers():
    c, conn = _cmd("quadplane")
    c.set_mode_guided(); assert _set_mode_number(conn) == 15
    c.loiter();          assert _set_mode_number(conn) == 19  # QLOITER
    c.land();            assert _set_mode_number(conn) == 20  # QLAND
    c.rtl();             assert _set_mode_number(conn) == 21  # QRTL


def test_quadplane_vtol_takeoff_uses_nav_vtol_takeoff():
    c, conn = _cmd("quadplane")
    c.vtol_takeoff(40)
    assert conn.mav.cmds[-1][0] == NAV_VTOL_TAKEOFF
    assert conn.mav.cmds[-1][7] == 40  # alt in param7


def test_quadplane_transition_sends_do_vtol_transition_states():
    c, conn = _cmd("quadplane")
    c.transition(fixed_wing=True)
    assert conn.mav.cmds[-1][0] == DO_VTOL_TRANSITION
    assert conn.mav.cmds[-1][1] == mavutil.mavlink.MAV_VTOL_STATE_FW
    c.transition(fixed_wing=False)
    assert conn.mav.cmds[-1][1] == mavutil.mavlink.MAV_VTOL_STATE_MC


# ── Rover (GUIDED=15 / HOLD=4 / RTL=11; no land) ───────────────────────────────────────────────────

def test_rover_mode_numbers():
    c, conn = _cmd("rover")
    c.set_mode_guided(); assert _set_mode_number(conn) == 15
    c.loiter();          assert _set_mode_number(conn) == 4   # HOLD
    c.rtl();             assert _set_mode_number(conn) == 11


def test_unknown_class_falls_back_to_copter():
    c, conn = _cmd("seaplane")
    c.set_mode_guided(); assert _set_mode_number(conn) == 4  # copter GUIDED
