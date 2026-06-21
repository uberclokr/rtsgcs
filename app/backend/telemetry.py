"""Decode raw MAVLink telemetry into normalized SI-unit records.

The backend normalizes (ADR-0007): the frontend consumes clean SI values, not MAVLink scaling.
"""


HEADING_UNKNOWN = 65535  # MAVLink sentinel: heading not available


def is_valid_fix(decoded: dict) -> bool:
    """A decoded position is only renderable once the unit has a GPS fix.

    Before lock, GLOBAL_POSITION_INT reports lat/lon 0,0; rendering that would drop the unit at
    the Gulf of Guinea. (Coarser garbage from an unconverged EKF can't be caught here without
    GPS fix-type, which this message doesn't carry.)
    """
    return not (decoded["lat"] == 0 and decoded["lon"] == 0)


def decode_attitude(sysid: int, fields: dict) -> dict:
    """Normalize a MAVLink ATTITUDE message into the unit's attitude (roll/pitch/yaw radians).

    ATTITUDE already reports radians, so this is a tag-and-pass-through — but it keeps the SI
    contract (ADR-0007) explicit and gives the frontend a clean roll/pitch/yaw to orient the glyph
    by, distinct from heading-over-ground (CONTEXT.md "Attitude").
    """
    return {
        "sysid": sysid,
        "roll_rad": fields["roll"],
        "pitch_rad": fields["pitch"],
        "yaw_rad": fields["yaw"],
        "time_boot_ms": fields["time_boot_ms"],
    }


def decode_global_position_int(sysid: int, fields: dict) -> dict:
    hdg = fields["hdg"]
    return {
        "sysid": sysid,
        "lat": fields["lat"] / 1e7,
        "lon": fields["lon"] / 1e7,
        "msl_m": fields["alt"] / 1000.0,
        "relative_alt_m": fields["relative_alt"] / 1000.0,
        "vx_ms": fields["vx"] / 100.0,
        "vy_ms": fields["vy"] / 100.0,
        "heading_deg": None if hdg == HEADING_UNKNOWN else hdg / 100.0,
        "time_boot_ms": fields["time_boot_ms"],
    }
