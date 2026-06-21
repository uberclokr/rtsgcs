"""Airframe recognition (Slice 19, ADR-0017): override authored Profile speed/accel fields from
*polled* ArduPilot params, footprint stays authored.

The reference iteration recognised QuadPlanes by polling a single param (`Q_ENABLE`) with
`PARAM_REQUEST_READ` — a targeted read, never a `PARAM_REQUEST_LIST` dump. This module generalises
that idiom: for each vehicle class it names a *handful* of perf params, maps each to the matching
`Profile` field with a unit converter (ArduPilot stores some speeds in cm/s), and keeps a per-slot
store of the effective (possibly overridden) profile. Footprint and turn radius have **no** ArduPilot
parameter (ADR-0017), so they are never in the poll set and always remain the authored catalog value.

A unit's class fixes its capabilities, so `Profile` is frozen: an override builds a *new* Profile via
`dataclasses.replace` keyed on the slot, never mutating the shared authored catalog. Mock units have
no real params and so are simply never polled — they keep `profile_for(class)` unchanged.
"""

from dataclasses import dataclass, replace
from typing import Callable

from profiles import Profile, profile_for


@dataclass(frozen=True)
class ParamSpec:
    """How one polled param maps onto a Profile: the target field and a raw->SI converter."""

    field: str                       # the Profile field this param overrides
    to_si: Callable[[float], float]  # convert the raw param value into the field's SI unit (m/s, m/s^2)


def _identity(v: float) -> float:
    return float(v)


def _cm_to_m(v: float) -> float:
    # ArduPilot WPNAV_* speeds/accels are centimetres; the Profile is SI metres.
    return float(v) / 100.0


# Per-class perf params to poll, mapped onto Profile fields. Sources:
#   copter  — ArduCopter WPNAV_SPEED / WPNAV_ACCEL: horizontal waypoint speed (cm/s) and accel
#             (cm/s^2); WPNAV_SPEED_UP is the climb rate (cm/s). These are exactly the values the mock
#             dynamics integrate, so a real copter's tuned navigation governs its rendered motion.
#   plane   — ArduPlane AIRSPEED_CRUISE (m/s) is the cruise airspeed in modern firmware (the legacy
#             TRIM_ARSPD_CM, cm/s, is also polled as a fallback for older builds).
#   quadplane — fixed-wing cruise once transitioned uses the same AIRSPEED_CRUISE; the copter-side
#             VTOL climb is governed by Q_WP_SPEED_UP / Q_WP_ACCEL (the QuadPlane WPNAV mirror).
#   rover   — ArduRover CRUISE_SPEED (m/s) and ATC_ACCEL_MAX (m/s^2) set ground cruise and accel.
# Footprint/turn-radius are deliberately absent: no ArduPilot param exists for physical size.
PERF_PARAMS: dict[str, dict[str, ParamSpec]] = {
    "copter": {
        "WPNAV_SPEED": ParamSpec("cruise_speed_mps", _cm_to_m),
        "WPNAV_ACCEL": ParamSpec("max_accel_mps2", _cm_to_m),
        "WPNAV_SPEED_UP": ParamSpec("climb_rate_mps", _cm_to_m),
    },
    "quadplane": {
        "AIRSPEED_CRUISE": ParamSpec("cruise_speed_mps", _identity),
        "Q_WP_SPEED_UP": ParamSpec("climb_rate_mps", _cm_to_m),
        "Q_WP_ACCEL": ParamSpec("max_accel_mps2", _cm_to_m),
    },
    "plane": {
        "AIRSPEED_CRUISE": ParamSpec("cruise_speed_mps", _identity),
        "TRIM_ARSPD_CM": ParamSpec("cruise_speed_mps", _cm_to_m),  # legacy firmware fallback
    },
    "rover": {
        "CRUISE_SPEED": ParamSpec("cruise_speed_mps", _identity),
        "ATC_ACCEL_MAX": ParamSpec("max_accel_mps2", _identity),
    },
}

_DEFAULT_CLASS = "copter"  # match profiles._DEFAULT_CLASS: an unknown class polls the copter set


def _params_for(vehicle_class: str) -> dict[str, ParamSpec]:
    return PERF_PARAMS.get(vehicle_class, PERF_PARAMS[_DEFAULT_CLASS])


def perf_param_names(vehicle_class: str) -> list[str]:
    """The targeted set of param names to PARAM_REQUEST_READ for a class (never a full dump)."""
    return list(_params_for(vehicle_class).keys())


class ProfileStore:
    """Per-slot effective performance profile. Defaults to the authored `profile_for(class)`;
    `apply_param` folds a polled PARAM_VALUE onto the matching field, building a new frozen Profile.
    """

    def __init__(self) -> None:
        self._profiles: dict[int, Profile] = {}

    def effective(self, slot: int, vehicle_class: str) -> Profile:
        """The slot's effective profile — overridden if any perf param has landed, else authored."""
        return self._profiles.get(slot, profile_for(vehicle_class))

    def apply_param(self, slot: int, vehicle_class: str, param_id: str, value: float) -> bool:
        """Override the matching Profile field for this slot from a polled param. Returns True if the
        param was a recognised perf param (and thus changed the effective profile), False otherwise."""
        spec = _params_for(vehicle_class).get(param_id)
        if spec is None:
            return False  # not a perf param we polled — ignore (e.g. unrelated PARAM_VALUE traffic)
        base = self._profiles.get(slot, profile_for(vehicle_class))
        self._profiles[slot] = replace(base, **{spec.field: spec.to_si(value)})
        return True

    def clear(self, slot: int) -> None:
        """Drop a slot's override so a re-spawn into the slot starts from the authored profile."""
        self._profiles.pop(slot, None)
