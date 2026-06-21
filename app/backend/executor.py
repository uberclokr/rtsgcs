"""Per-unit order executor (ADR-0003).

Owns a unit's in-flight order: runs the Launch choreography (per vehicle class, ADR-0012/0019),
issues Moves as GUIDED gotos (ADR-0008), flies waypoint chains by advancing goto-by-goto on
telemetry-detected arrival, tracks the unit lifecycle, and applies override. It talks to a Commander
(semantic arm/set_mode_guided/takeoff/goto/...) so the MAVLink encoding stays separate and the logic
stays testable.

The per-class differences ride one **capability table** (`_CAPABILITIES`) plus a **launch registry**
(`LAUNCH_SEQUENCES`), so the verb dispatch reads the same for every class and adding a class is data,
not a new `if class ==` branch:

  - **copter** — multirotor: vertical takeoff, hovers (LOITER), lands in place.
  - **quadplane** — VTOL hybrid: VTOL takeoff; a Move auto-selects its transit mode by distance
    (ADR-0019) — hover-translate under `VTOL_TRANSIT_THRESHOLD_M`, else transition to fixed-wing
    cruise and back to VTOL to arrive; holds in QLOITER; lands (QLAND).
  - **plane** — fixed-wing: runway takeoff; cannot hover or land in place, so hold/Stop/Loiter orbit
    a point (LOITER) and the Land verb is unavailable (approach/RTL only).
  - **rover** — ground vehicle: arm + GUIDED + 2-D goto, no takeoff/altitude; takeoff-shaped and
    land-shaped verbs are unavailable.
"""

import math

# lifecycle states
INITIALIZING = "initializing"  # SITL EKF spin-up (~30-60 s) before the first valid fix (ADR-0015)
GROUNDED = "grounded"
LAUNCHING = "launching"
AIRBORNE = "airborne"

INFLIGHT_AGL = 2.0  # m: a first fix above this means the unit booted already aloft (in-flight spawn)
TOUCHDOWN_AGL = 1.0  # m: below this a returning/landing unit counts as back on the ground
ARRIVAL_RADIUS_M = 15.0  # m: within this of the current chain waypoint counts as arrived

# Quadplane Move auto-transit threshold (ADR-0019): a Move farther than this transitions to
# fixed-wing for the cruise then back to VTOL to arrive; a shorter reposition hover-translates in
# multirotor. Configurable so a deployment can tune the hover/cruise crossover.
VTOL_TRANSIT_THRESHOLD_M = 300.0


def _horiz_dist_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Approximate horizontal distance in metres (equirectangular — fine at waypoint scales)."""
    mlat = math.radians((lat1 + lat2) / 2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1) * math.cos(mlat)
    return 6371000.0 * math.hypot(dlat, dlon)


# ── Per-class Launch choreography (LAUNCH_SEQUENCES registry, ADR-0012) ─────────────────────────────

def _copter_launch(commander, alt):
    commander.arm()
    commander.set_mode_guided()
    commander.takeoff(alt)


def _plane_launch(commander, alt):
    # Fixed-wing runway takeoff: arm, GUIDED, then NAV_TAKEOFF to climb out (reference main.py).
    commander.arm()
    commander.set_mode_guided()
    commander.takeoff(alt)


def _quadplane_launch(commander, alt):
    # VTOL takeoff: arm, GUIDED (covers VTOL takeoff on plane firmware), then NAV_VTOL_TAKEOFF — a
    # vertical liftoff, no runway (ADR-0019, reference main.py).
    commander.arm()
    commander.set_mode_guided()
    commander.vtol_takeoff(alt)


def _rover_launch(commander, alt):
    # Ground vehicle: there is no takeoff — "launch" just arms and goes to GUIDED so a Move can drive
    # it. The alt is ignored (rover is 2-D).
    commander.arm()
    commander.set_mode_guided()


LAUNCH_SEQUENCES = {
    "copter": _copter_launch,
    "plane": _plane_launch,
    "quadplane": _quadplane_launch,
    "rover": _rover_launch,
}


# ── Per-class capability table ──────────────────────────────────────────────────────────────────────
# `airborne_after_launch` is False for a rover: a 2-D ground unit has no climb-to-altitude phase, so
# its Launch settles it straight to AIRBORNE (drivable) rather than waiting on a takeoff altitude that
# never comes. `land`/`rtl` flag whether those verbs apply (a plane can't land in place; a rover has
# no altitude to return through), so the dispatch refuses an inapplicable verb uniformly.
class _Capabilities:
    __slots__ = ("airborne_after_launch", "can_land", "can_rtl", "vtol_transit")

    def __init__(self, airborne_after_launch=True, can_land=True, can_rtl=True, vtol_transit=False):
        self.airborne_after_launch = airborne_after_launch
        self.can_land = can_land
        self.can_rtl = can_rtl
        self.vtol_transit = vtol_transit


_CAPABILITIES: dict[str, _Capabilities] = {
    "copter": _Capabilities(),
    "plane": _Capabilities(can_land=False),                       # no land-in-place (ADR-0019)
    "quadplane": _Capabilities(vtol_transit=True),               # auto transit-mode Move (ADR-0019)
    "rover": _Capabilities(airborne_after_launch=False,          # 2-D: drivable right after launch
                           can_land=False, can_rtl=True),        # no altitude/land semantics
}


def _capabilities(vehicle_class: str) -> _Capabilities:
    return _CAPABILITIES.get(vehicle_class, _CAPABILITIES["copter"])


class OrderExecutor:
    def __init__(self, commander, vehicle_class="copter", initializing=False):
        self.commander = commander
        self.vehicle_class = vehicle_class
        self.caps = _capabilities(vehicle_class)
        # The commander encodes mode numbers per class (commander.py); keep its class in step with the
        # executor's so a reused commander (re-spawn into the same slot, main.py) speaks the new class.
        if hasattr(commander, "vehicle_class"):
            commander.vehicle_class = vehicle_class
        # SITL units boot INITIALIZING until their EKF settles and the first valid fix arrives
        # (ADR-0015); mock units boot already-fixed, so they start GROUNDED.
        self.lifecycle = INITIALIZING if initializing else GROUNDED
        self.order = None
        self.chain: list[dict] = []  # remaining waypoints; chain[0] is the current goto target
        self._takeoff_alt = 0.0
        # Last telemetry position, so a quadplane Move can pick its transit mode by leg distance
        # (ADR-0019). None until the first fix; an unknown origin defaults to hover-translate.
        self._last_lat = None
        self._last_lon = None

    def submit(self, order: dict) -> None:
        kind = order["order"]
        if self.lifecycle == INITIALIZING:
            return  # no commands until the EKF is ready and the unit has a fix
        if kind == "launch":
            alt = order.get("params", {}).get("alt", 30)
            LAUNCH_SEQUENCES.get(self.vehicle_class, _copter_launch)(self.commander, alt)
            self.order = "launch"
            self._takeoff_alt = alt
            # A rover has no climb-out phase (no altitude), so its Launch settles straight to AIRBORNE
            # (drivable). Aircraft go LAUNCHING and reach AIRBORNE once on_telemetry sees the takeoff
            # altitude attained.
            if self.caps.airborne_after_launch:
                self.lifecycle = LAUNCHING
            else:
                self.lifecycle = AIRBORNE
                self.order = None
        elif kind == "move":
            # No silent arm: a Move only acts on an airborne unit (the frontend prompts to Launch
            # grounded ones). A new Move overrides the current order — GUIDED supersedes the goto,
            # and any in-flight waypoint chain is discarded.
            if self.lifecycle == AIRBORNE:
                p = order["params"]
                self.chain = []
                layer = p.get("layer")
                if layer is not None and layer != p["alt"]:
                    # Size-aware layered transit (ADR-0018), flown as a two-leg chain: translate to
                    # the cell at the unit's distinct layer altitude (leg 0, held across the move),
                    # then on horizontal arrival descend in place into the arrival altitude (leg 1).
                    # Vertical separation alone keeps the group apart in transit — no avoidance. The
                    # translating leg goes through _move so a quadplane still auto-picks its transit
                    # mode (ADR-0019); the descent leg is flown by on_telemetry's chain advance.
                    self.chain = [
                        {"lat": p["lat"], "lon": p["lon"], "alt": layer},      # climb-and-hold
                        {"lat": p["lat"], "lon": p["lon"], "alt": p["alt"]},   # descend into cell
                    ]
                    self._move(p["lat"], p["lon"], layer)
                else:
                    self._move(p["lat"], p["lon"], p["alt"])
                self.order = "move"
        elif kind == "chain_append":
            # Shift-right-click queues a waypoint (ADR-0008). Starting a fresh chain flies its first
            # point now; appending to a chain already in flight just enqueues — the current goto holds.
            if self.lifecycle == AIRBORNE:
                wp = order["params"]
                if self.order != "chain":
                    self.chain = [wp]
                    self._move(wp["lat"], wp["lon"], wp["alt"])
                    self.order = "chain"
                else:
                    self.chain.append(wp)
        elif kind == "disarm":
            # Force-disarm: the GCS terrain-crash reaction (ADR-0005, sim-gated on the frontend) and
            # the manual Stop. Forced because a crash happens in flight, where a normal disarm is
            # refused. Always honored regardless of lifecycle, then the unit is back on the ground.
            self.commander.disarm(force=True)
            self.lifecycle = GROUNDED
            self.order = None
            self.chain = []
        elif kind in ("stop", "loiter", "rtl", "land"):
            # Mode-change verbs only act on a unit that's up — there's nothing to halt, return, or
            # land when it's grounded. A verb the class can't do is refused before any command goes
            # out: a plane can't land in place (LOITER orbit / RTL only, ADR-0019); a rover has no
            # land semantics. Stop/Loiter are the class hold (LOITER orbit for a plane, HOLD for a
            # rover) and always available. Stop also cancels the active order (idle hold); RTL/Land
            # complete to grounded via on_telemetry once the unit touches down.
            if kind == "land" and not self.caps.can_land:
                return  # unavailable for this class — no-op, the UI hides the verb
            if kind == "rtl" and not self.caps.can_rtl:
                return
            if self.lifecycle != GROUNDED:
                self.chain = []  # any verb abandons an in-flight chain
                if kind == "stop":
                    self.commander.loiter()
                    self.order = None
                elif kind == "loiter":
                    self.commander.loiter()
                    self.order = "loiter"
                elif kind == "rtl":
                    self.commander.rtl()
                    self.order = "rtl"
                elif kind == "land":
                    self.commander.land()
                    self.order = "land"

    def _move(self, lat: float, lon: float, alt: float) -> None:
        """Fly to a point with the class-appropriate transit. Copter/plane/rover just goto in GUIDED
        (the autopilot flies the leg in its own way — a plane arrives and orbits, a rover drives in
        2-D). A quadplane auto-selects its transit mode by leg distance (ADR-0019): a short reposition
        hover-translates in multirotor, a long one transitions to fixed-wing for the cruise then back
        to VTOL to arrive. The goto target is the same; only the transition framing differs."""
        if self.caps.vtol_transit and self._last_lat is not None:
            leg_m = _horiz_dist_m(self._last_lat, self._last_lon, lat, lon)
            if leg_m > VTOL_TRANSIT_THRESHOLD_M:
                # Long leg: go on the wing to cruise, fly there, then drop back to VTOL to arrive/hold.
                self.commander.transition(fixed_wing=True)
                self.commander.goto(lat, lon, alt)
                self.commander.transition(fixed_wing=False)
                return
        # Short quadplane leg, or any other class: a plain GUIDED goto (quadplane hover-translates).
        self.commander.goto(lat, lon, alt)

    def on_telemetry(self, decoded: dict) -> None:
        if "lat" in decoded and "lon" in decoded:
            self._last_lat = decoded["lat"]
            self._last_lon = decoded["lon"]
        if self.lifecycle == INITIALIZING:
            # First valid fix means the EKF is ready (ADR-0015). Settle to airborne if the unit
            # booted already aloft (in-flight SITL spawn), otherwise grounded.
            agl = decoded.get("relative_alt_m", 0.0)
            self.lifecycle = AIRBORNE if agl > INFLIGHT_AGL else GROUNDED
        elif self.lifecycle == LAUNCHING:
            agl = decoded.get("relative_alt_m", 0.0)
            if agl >= self._takeoff_alt * 0.95:
                self.lifecycle = AIRBORNE
                self.order = None
        elif self.lifecycle == AIRBORNE and self.order in ("rtl", "land"):
            # A returning/landing unit that has settled onto the surface is down.
            if decoded.get("relative_alt_m", 1.0) < TOUCHDOWN_AGL:
                self.lifecycle = GROUNDED
                self.order = None
        elif self.order in ("chain", "move") and self.chain:
            # A waypoint chain (order=="chain") or a layered Move's transit chain (order=="move",
            # ADR-0018): when the unit reaches the current leg horizontally, drop it and fly the
            # next. For a layered Move that next leg is the descent into the arrival cell; finishing
            # clears the order.
            target = self.chain[0]
            if _horiz_dist_m(decoded["lat"], decoded["lon"], target["lat"], target["lon"]) < ARRIVAL_RADIUS_M:
                self.chain.pop(0)
                if self.chain:
                    nxt = self.chain[0]
                    self._move(nxt["lat"], nxt["lon"], nxt["alt"])
                else:
                    self.order = None

    def status(self) -> dict:
        return {"lifecycle": self.lifecycle, "order": self.order, "chain": list(self.chain)}
