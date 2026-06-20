"""Decode raw MAVLink telemetry into normalized SI-unit records.

The backend normalizes (ADR-0007): the frontend consumes clean SI values, not MAVLink scaling.
"""


HEADING_UNKNOWN = 65535  # MAVLink sentinel: heading not available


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
