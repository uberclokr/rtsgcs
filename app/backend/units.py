"""The unit entity model.

Every unit carries faction + commandable from day one (ADR-0011) so selection/rendering can
distinguish own-faction units we command from observe-only contacts (ADS-B, added later).
"""

from dataclasses import dataclass


@dataclass
class Unit:
    sysid: int
    faction: str = "own"
    commandable: bool = True
    is_sim: bool = True
    vehicle_class: str = "copter"  # drives the render glyph (X-frame vs dart, ADR-0024)


def unit_telemetry_message(unit: Unit, decoded: dict) -> dict:
    """The /ws broadcast for a unit: identity merged with its latest decoded telemetry."""
    return {
        "type": "unit_telemetry",
        "unit": {
            "sysid": unit.sysid,
            "faction": unit.faction,
            "commandable": unit.commandable,
            "is_sim": unit.is_sim,
            "vehicle_class": unit.vehicle_class,
            **decoded,
        },
    }
