"""Per-class performance profiles (ADR-0017).

A `Profile` is the single object that captures a unit's *performance profile* (CONTEXT.md): its
cruise/accel/climb, turn radius, and footprint. One object is consumed by three otherwise-unrelated
concerns, so they never disagree about a unit's capabilities:

  - **mock flight dynamics** (this slice, Slice 8): accelerate toward `cruise_speed_mps` along the
    bearing, integrate real horizontal velocity, and climb at `climb_rate_mps`;
  - **formation separation** (Slice 18): space units by `footprint_m`;
  - **airframe recognition** (Slice 19) and **size-aware pathing** (Slice 20): the same `footprint_m`
    and turn/speed fields drive group geometry.

ADR-0017 makes the profile a **hybrid**: the catalog below supplies authored per-class defaults and,
critically, the `footprint_m` — which has *no* ArduPilot parameter and so cannot be polled — while a
later slice may override the speed/accel fields from real/SITL params. The catalog is therefore
necessary, not merely convenient: a params-only model could never know footprint.

The numeric values are deliberately *believable* small-UAV figures, not vendor specs; each carries a
comment for its reasoning so a later slice can refine against measured params.
"""

from dataclasses import dataclass


@dataclass(frozen=True)
class Profile:
    """A unit's performance profile (CONTEXT.md). Frozen: a unit's class fixes its capabilities for
    the unit's life; param overrides (ADR-0017) build a *new* Profile via `dataclasses.replace`
    rather than mutating in place.

    Units are SI: speeds/rates in m/s, accel in m/s^2, radii/footprint in metres.
    """

    cruise_speed_mps: float  # steady-state horizontal speed the unit settles at in transit
    max_accel_mps2: float    # horizontal accel used to ramp from rest up to cruise (and to brake)
    climb_rate_mps: float    # vertical speed when changing altitude
    turn_radius_m: float     # minimum horizontal turn radius — fixed-wing can't hover/pivot
    footprint_m: float       # physical size to keep clear around the unit (authored; no MAVLink param)


# Authored per-class catalog (ADR-0017). Keyed by *vehicle class* (CONTEXT.md): copter, quadplane,
# plane, rover. Values are representative of small multirotor / VTOL / fixed-wing / ground platforms.
#
#   copter    — agile multirotor: brisk cruise, high accel, pivots in place (turn_radius ~0), small.
#   quadplane — VTOL hybrid: cruises faster than a copter but accelerates/climbs more sluggishly under
#               its heavier airframe; needs a real turn radius once on the wing.
#   plane     — pure fixed-wing: fastest cruise, must keep airspeed up (low accel, can't slow to hover),
#               largest turn radius and wingspan footprint.
#   rover     — ground vehicle: slow, never climbs, modest turning, compact footprint.
_CATALOG: dict[str, Profile] = {
    "copter": Profile(
        cruise_speed_mps=12.0,  # ~43 km/h — typical commanded WPNAV_SPEED for a survey multirotor
        max_accel_mps2=4.0,     # reaches cruise in ~3 s; multirotors out-accelerate fixed-wing
        climb_rate_mps=4.0,     # ~ArduCopter default WPNAV_SPEED_UP (2.5 m/s) rounded up for liveliness
        turn_radius_m=0.0,      # yaws/translates in place — no minimum radius
        footprint_m=1.5,        # ~prop-tip span of a mid-size quad
    ),
    "quadplane": Profile(
        cruise_speed_mps=20.0,  # cruises on the wing faster than a copter
        max_accel_mps2=2.5,     # heavier hybrid airframe ramps up more slowly than a copter
        climb_rate_mps=3.0,     # climbs slower than a light copter
        turn_radius_m=80.0,     # fixed-wing-like once transitioned; far from hovering
        footprint_m=3.0,        # larger span than a copter (wing + VTOL motors)
    ),
    "plane": Profile(
        cruise_speed_mps=25.0,  # ~90 km/h — small fixed-wing cruise; the fastest class
        max_accel_mps2=2.0,     # must build airspeed gradually; lowest accel of the airframes
        climb_rate_mps=3.0,     # trades airspeed for climb; modest sustained climb rate
        turn_radius_m=120.0,    # largest radius — can't slow down, banks a wide arc
        footprint_m=3.5,        # largest wingspan footprint
    ),
    "rover": Profile(
        cruise_speed_mps=6.0,   # ~22 km/h ground speed
        max_accel_mps2=3.0,     # brisk off the line but capped low top speed
        climb_rate_mps=0.0,     # ground vehicle: never changes altitude on its own
        turn_radius_m=2.0,      # skid/Ackermann turn within a couple of metres
        footprint_m=1.2,        # compact wheeled chassis
    ),
}

# Fallback for an unrecognised class: treat it as a copter (the MVP default class). Centralised here
# so dynamics/separation/recognition all resolve an unknown class identically.
_DEFAULT_CLASS = "copter"


def profile_for(vehicle_class: str) -> Profile:
    """Resolve the authored profile for a vehicle class, defaulting to copter for an unknown class."""
    return _CATALOG.get(vehicle_class, _CATALOG[_DEFAULT_CLASS])


def vehicle_classes() -> list[str]:
    """The authored classes in the catalog (for tests / catalog introspection)."""
    return sorted(_CATALOG)
