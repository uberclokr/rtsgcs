"""Per-unit order executor (ADR-0003).

Owns a unit's in-flight order: runs the Launch choreography (per vehicle class — copter only in
MVP, ADR-0012), issues Moves as GUIDED gotos (ADR-0008), flies waypoint chains by advancing
goto-by-goto on telemetry-detected arrival, tracks the unit lifecycle, and applies override. It
talks to a Commander (semantic arm/set_mode_guided/takeoff/goto) so the MAVLink encoding stays
separate and the logic stays testable.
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


def _horiz_dist_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Approximate horizontal distance in metres (equirectangular — fine at waypoint scales)."""
    mlat = math.radians((lat1 + lat2) / 2)
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1) * math.cos(mlat)
    return 6371000.0 * math.hypot(dlat, dlon)


def _copter_launch(commander, alt):
    commander.arm()
    commander.set_mode_guided()
    commander.takeoff(alt)


LAUNCH_SEQUENCES = {"copter": _copter_launch}


class OrderExecutor:
    def __init__(self, commander, vehicle_class="copter", initializing=False):
        self.commander = commander
        self.vehicle_class = vehicle_class
        # SITL units boot INITIALIZING until their EKF settles and the first valid fix arrives
        # (ADR-0015); mock units boot already-fixed, so they start GROUNDED.
        self.lifecycle = INITIALIZING if initializing else GROUNDED
        self.order = None
        self.chain: list[dict] = []  # remaining waypoints; chain[0] is the current goto target
        self._takeoff_alt = 0.0

    def submit(self, order: dict) -> None:
        kind = order["order"]
        if self.lifecycle == INITIALIZING:
            return  # no commands until the EKF is ready and the unit has a fix
        if kind == "launch":
            alt = order.get("params", {}).get("alt", 30)
            LAUNCH_SEQUENCES[self.vehicle_class](self.commander, alt)
            self.lifecycle = LAUNCHING
            self.order = "launch"
            self._takeoff_alt = alt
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
                    # Vertical separation alone keeps the group apart in transit — no avoidance.
                    self.chain = [
                        {"lat": p["lat"], "lon": p["lon"], "alt": layer},      # climb-and-hold
                        {"lat": p["lat"], "lon": p["lon"], "alt": p["alt"]},   # descend into cell
                    ]
                    self.commander.goto(p["lat"], p["lon"], layer)
                else:
                    self.commander.goto(p["lat"], p["lon"], p["alt"])
                self.order = "move"
        elif kind == "chain_append":
            # Shift-right-click queues a waypoint (ADR-0008). Starting a fresh chain flies its first
            # point now; appending to a chain already in flight just enqueues — the current goto holds.
            if self.lifecycle == AIRBORNE:
                wp = order["params"]
                if self.order != "chain":
                    self.chain = [wp]
                    self.commander.goto(wp["lat"], wp["lon"], wp["alt"])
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
            # land when it's grounded. Stop is a Loiter that also cancels the active order (idle
            # hold); the rest record their verb so the UI can show it. RTL/Land complete to grounded
            # via on_telemetry once the unit touches down.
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

    def on_telemetry(self, decoded: dict) -> None:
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
                    self.commander.goto(nxt["lat"], nxt["lon"], nxt["alt"])
                else:
                    self.order = None

    def status(self) -> dict:
        return {"lifecycle": self.lifecycle, "order": self.order, "chain": list(self.chain)}
