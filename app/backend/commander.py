"""MavCommander: maps the executor's semantic calls to MAVLink, addressed by the cached
target_system (ADR-0004). Thin encoding layer — the decision logic lives in OrderExecutor.
"""

from pymavlink import mavutil

# ArduCopter custom-mode numbers (pymavlink mode_mapping_acm; see CLAUDE.md "Flight-mode numbers").
COPTER_GUIDED = 4
COPTER_LOITER = 5
COPTER_RTL = 6
COPTER_LAND = 9
_POSITION_ONLY = 0b0000111111111000  # SET_POSITION_TARGET type_mask: use position, ignore vel/acc/yaw


class MavCommander:
    def __init__(self, conn, slot: int, registry):
        self.conn = conn
        self.slot = slot
        self.registry = registry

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
        self._set_mode(COPTER_GUIDED)

    def loiter(self) -> None:
        self._set_mode(COPTER_LOITER)  # hold position (also the Stop/Hold verbs)

    def rtl(self) -> None:
        self._set_mode(COPTER_RTL)  # return to launch

    def land(self) -> None:
        self._set_mode(COPTER_LAND)  # land in place

    def takeoff(self, alt: float) -> None:
        self.conn.mav.command_long_send(
            self._target(), 1, mavutil.mavlink.MAV_CMD_NAV_TAKEOFF, 0,
            0, 0, 0, 0, 0, 0, alt,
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
