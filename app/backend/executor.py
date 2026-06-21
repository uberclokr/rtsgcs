"""Per-unit order executor (ADR-0003).

Owns a unit's in-flight order: runs the Launch choreography (per vehicle class — copter only in
MVP, ADR-0012), issues Moves as GUIDED gotos (ADR-0008), tracks the unit lifecycle, and applies
override. It talks to a Commander (semantic arm/set_mode_guided/takeoff/goto) so the MAVLink
encoding stays separate and the logic stays testable.
"""

# lifecycle states
GROUNDED = "grounded"
LAUNCHING = "launching"
AIRBORNE = "airborne"

TOUCHDOWN_AGL = 1.0  # m: below this a returning/landing unit counts as back on the ground


def _copter_launch(commander, alt):
    commander.arm()
    commander.set_mode_guided()
    commander.takeoff(alt)


LAUNCH_SEQUENCES = {"copter": _copter_launch}


class OrderExecutor:
    def __init__(self, commander, vehicle_class="copter"):
        self.commander = commander
        self.vehicle_class = vehicle_class
        self.lifecycle = GROUNDED
        self.order = None
        self._takeoff_alt = 0.0

    def submit(self, order: dict) -> None:
        kind = order["order"]
        if kind == "launch":
            alt = order.get("params", {}).get("alt", 30)
            LAUNCH_SEQUENCES[self.vehicle_class](self.commander, alt)
            self.lifecycle = LAUNCHING
            self.order = "launch"
            self._takeoff_alt = alt
        elif kind == "move":
            # No silent arm: a Move only acts on an airborne unit (the frontend prompts to Launch
            # grounded ones). A new Move overrides the current order — GUIDED supersedes the goto.
            if self.lifecycle == AIRBORNE:
                p = order["params"]
                self.commander.goto(p["lat"], p["lon"], p["alt"])
                self.order = "move"
        elif kind == "disarm":
            # Force-disarm: the GCS terrain-crash reaction (ADR-0005, sim-gated on the frontend) and
            # the manual Stop. Forced because a crash happens in flight, where a normal disarm is
            # refused. Always honored regardless of lifecycle, then the unit is back on the ground.
            self.commander.disarm(force=True)
            self.lifecycle = GROUNDED
            self.order = None
        elif kind in ("stop", "loiter", "rtl", "land"):
            # Mode-change verbs only act on a unit that's up — there's nothing to halt, return, or
            # land when it's grounded. Stop is a Loiter that also cancels the active order (idle
            # hold); the rest record their verb so the UI can show it. RTL/Land complete to grounded
            # via on_telemetry once the unit touches down.
            if self.lifecycle != GROUNDED:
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
        if self.lifecycle == LAUNCHING:
            agl = decoded.get("relative_alt_m", 0.0)
            if agl >= self._takeoff_alt * 0.95:
                self.lifecycle = AIRBORNE
                self.order = None
        elif self.lifecycle == AIRBORNE and self.order in ("rtl", "land"):
            # A returning/landing unit that has settled onto the surface is down.
            if decoded.get("relative_alt_m", 1.0) < TOUCHDOWN_AGL:
                self.lifecycle = GROUNDED
                self.order = None

    def status(self) -> dict:
        return {"lifecycle": self.lifecycle, "order": self.order}
