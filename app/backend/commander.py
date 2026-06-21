"""MavCommander: maps the executor's semantic calls to MAVLink, addressed by the cached
target_system (ADR-0004). Thin encoding layer — the decision logic lives in OrderExecutor.

The mode numbers are per *vehicle class* (CONTEXT.md), not universal: the same "GUIDED" or "hold"
verb encodes to a different ArduPilot custom-mode number on copter vs plane vs rover (and a quadplane
adds the Q* VTOL modes). The verified numbers come from reference/backend/main.py
(`guided_mode()`/`loiter_mode()`) and CLAUDE.md "Flight-mode numbers"; firmware differs and several
were historically wrong, so they live in one table per class here rather than scattered as literals.
"""

from pymavlink import mavutil

# Per-class custom-mode numbers (CLAUDE.md "Flight-mode numbers"; reference main.py guided/loiter).
# Each class names only the verbs it actually supports; the executor's capability table (executor.py)
# is what refuses an unsupported verb — a missing key here is a redundant backstop (KeyError), not the
# primary guard. "hold" is the position/orbit hold a Stop/Loiter verb maps to for that class.
_MODES: dict[str, dict[str, int]] = {
    # ArduCopter (mode_mapping_acm): agile multirotor, hovers and lands in place.
    "copter": {"guided": 4, "hold": 5, "rtl": 6, "land": 9},
    # ArduPlane (mode_mapping_apm): fixed-wing — LOITER (12) orbits a point (it cannot hover); no
    # land-in-place mode is offered (approach/RTL only, ADR-0019).
    "plane": {"guided": 15, "hold": 12, "rtl": 11},
    # QuadPlane runs ArduPlane firmware (GUIDED=15 covers VTOL takeoff) but adds the Q* VTOL modes:
    # QHOVER=18, QLOITER=19 (VTOL position hold), QLAND=20, QRTL=21.
    "quadplane": {"guided": 15, "qhover": 18, "hold": 19, "land": 20, "rtl": 21},
    # ArduRover: ground vehicle — GUIDED=15 for goto, HOLD=4 to stop, RTL=11 to drive home. No
    # altitude / land semantics.
    "rover": {"guided": 15, "hold": 4, "rtl": 11},
}

_POSITION_ONLY = 0b0000111111111000  # SET_POSITION_TARGET type_mask: use position, ignore vel/acc/yaw


class MavCommander:
    def __init__(self, conn, slot: int, registry, vehicle_class: str = "copter"):
        self.conn = conn
        self.slot = slot
        self.registry = registry
        self.vehicle_class = vehicle_class

    def _modes(self) -> dict[str, int]:
        # Unknown class falls back to copter, matching profiles.profile_for (ADR-0017).
        return _MODES.get(self.vehicle_class, _MODES["copter"])

    def _target(self) -> int:
        return self.registry.target_system(self.slot) or self.slot

    def arm(self) -> None:
        self.conn.mav.command_long_send(
            self._target(), 1, mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM, 0,
            1, 0, 0, 0, 0, 0, 0,
        )

    def disarm(self, force: bool = False) -> None:
        # param1=0 disarms; param2=21196 is ArduPilot's "force" magic that disarms even in flight
        # (needed for the terrain-crash reaction — a normal disarm is refused while airborne).
        self.conn.mav.command_long_send(
            self._target(), 1, mavutil.mavlink.MAV_CMD_COMPONENT_ARM_DISARM, 0,
            0, 21196 if force else 0, 0, 0, 0, 0, 0,
        )

    def _set_mode(self, custom_mode: int) -> None:
        self.conn.mav.command_long_send(
            self._target(), 1, mavutil.mavlink.MAV_CMD_DO_SET_MODE, 0,
            mavutil.mavlink.MAV_MODE_FLAG_CUSTOM_MODE_ENABLED, custom_mode, 0, 0, 0, 0, 0,
        )

    def set_mode_guided(self) -> None:
        self._set_mode(self._modes()["guided"])

    def loiter(self) -> None:
        # Per-class position hold: copter/quadplane hover in place (LOITER/QLOITER), a plane orbits the
        # point (LOITER=12 — it can't hover), a rover stops (HOLD). Also the Stop/Hold verbs.
        self._set_mode(self._modes()["hold"])

    def rtl(self) -> None:
        self._set_mode(self._modes()["rtl"])  # return to launch

    def land(self) -> None:
        # Only copter (LAND=9) and quadplane (QLAND=20) land in place; plane/rover have no such mode
        # (the executor's capability table refuses the verb before we get here).
        self._set_mode(self._modes()["land"])

    def takeoff(self, alt: float) -> None:
        self.conn.mav.command_long_send(
            self._target(), 1, mavutil.mavlink.MAV_CMD_NAV_TAKEOFF, 0,
            0, 0, 0, 0, 0, 0, alt,
        )

    def vtol_takeoff(self, alt: float) -> None:
        # QuadPlane vertical takeoff (no runway): NAV_VTOL_TAKEOFF, run in GUIDED (reference main.py).
        self.conn.mav.command_long_send(
            self._target(), 1, mavutil.mavlink.MAV_CMD_NAV_VTOL_TAKEOFF, 0,
            0, 0, 0, 0, 0, 0, alt,
        )

    def transition(self, fixed_wing: bool) -> None:
        # DO_VTOL_TRANSITION: switch a quadplane between multirotor and fixed-wing flight (ADR-0019).
        # param1 = MAV_VTOL_STATE_FW (4) to go on the wing, _MC (3) to come back to VTOL.
        state = (mavutil.mavlink.MAV_VTOL_STATE_FW if fixed_wing
                 else mavutil.mavlink.MAV_VTOL_STATE_MC)
        self.conn.mav.command_long_send(
            self._target(), 1, mavutil.mavlink.MAV_CMD_DO_VTOL_TRANSITION, 0,
            state, 0, 0, 0, 0, 0, 0,
        )

    def goto(self, lat: float, lon: float, alt: float) -> None:
        self.conn.mav.set_position_target_global_int_send(
            0, self._target(), 1,
            mavutil.mavlink.MAV_FRAME_GLOBAL_RELATIVE_ALT_INT, _POSITION_ONLY,
            int(lat * 1e7), int(lon * 1e7), alt,
            0, 0, 0, 0, 0, 0, 0, 0,
        )

    def param_request_read(self, param_id: str) -> None:
        """Targeted single-param read (airframe recognition, ADR-0017): ask the autopilot for one
        named parameter by name, the way the reference polled Q_ENABLE. param_index=-1 means "look
        the param up by its string id". This is never a PARAM_REQUEST_LIST full dump — each perf
        param is fetched individually so the reply lands in PARAM_VALUE without a param-tree sync."""
        self.conn.mav.param_request_read_send(
            self._target(), 1, param_id.encode("ascii"), -1,
        )
