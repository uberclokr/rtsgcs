"""Grid formation expansion (ADR-0010).

A group Move expands into per-unit deconflicted goals: a grid centred on the target with rows
perpendicular to the travel bearing (group centroid -> target) and each unit on its own altitude
layer. Pure function — the executor/main wiring just feeds it current positions.
"""

import math

_M_PER_DEG = 111320.0


def grid_formation(members, target, *, spacing: float = 15.0, alt_layer: float = 5.0):
    """members: [(sysid, lat, lon), ...]; target: (lat, lon, alt).

    Returns {sysid: (lat, lon, alt)}.
    """
    tlat, tlon, talt = target
    members = sorted(members, key=lambda m: m[0])  # deterministic slot assignment
    n = len(members)

    clat = sum(m[1] for m in members) / n
    clon = sum(m[2] for m in members) / n
    east0 = (tlon - clon) * math.cos(math.radians(tlat))
    north0 = tlat - clat
    bearing = math.atan2(east0, north0) if (east0 or north0) else 0.0

    fwd = (math.sin(bearing), math.cos(bearing))   # along travel (east, north)
    right = (math.cos(bearing), -math.sin(bearing))  # perpendicular (east, north)

    cols = math.ceil(math.sqrt(n))
    rows = math.ceil(n / cols)

    goals = {}
    for i, (sysid, _, _) in enumerate(members):
        col, row = i % cols, i // cols
        r_off = (col - (cols - 1) / 2) * spacing  # perpendicular to bearing
        f_off = (row - (rows - 1) / 2) * spacing  # along bearing
        east_m = right[0] * r_off + fwd[0] * f_off
        north_m = right[1] * r_off + fwd[1] * f_off
        dlat = north_m / _M_PER_DEG
        dlon = east_m / (_M_PER_DEG * math.cos(math.radians(tlat)))
        goals[sysid] = (tlat + dlat, tlon + dlon, talt + i * alt_layer)
    return goals
