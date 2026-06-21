"""Grid formation expansion + size-aware transit (ADR-0010, refined by ADR-0018).

A group Move expands into per-unit deconflicted goals: a grid centred on the target with rows
perpendicular to the travel bearing (group centroid -> target) and each unit on its own altitude
layer. ADR-0018 makes it *size-aware*:

  - grid **spacing scales with footprint** (ADR-0017) — larger airframes get more clearance, keyed
    to the largest footprint in the group so the biggest member is always cleared;
  - each unit is assigned a **distinct transit altitude layer** it climbs to before translating and
    holds across the move, descending into its cell only on arrival — vertical separation alone
    guarantees no mid-transit collision (no reactive avoidance, ADR-0018).

Pure functions — the executor/main wiring just feeds them current positions and footprints.
"""

import math

_M_PER_DEG = 111320.0

# Spacing model (ADR-0018): a base gap between cells plus a multiple of the group's largest
# footprint. Larger airframes open the grid up; with the default footprint a copter (1.5 m) keeps
# roughly the ADR-0010 fixed spacing, while a plane (3.5 m) gets visibly wider clearance.
_BASE_SPACING_M = 10.0
_FOOTPRINT_CLEARANCE = 3.0  # cell gap grows by this * largest footprint

# Transit-layer model (ADR-0018): distinct altitude shelves, base cruise alt + k*LAYER_GAP.
LAYER_GAP_M = 10.0


def footprint_spacing(footprints) -> float:
    """Grid spacing (m) for a group, scaled by its *largest* footprint (ADR-0018).

    `footprints`: iterable of footprint_m values, or None/empty for the legacy fixed spacing.
    Keyed to the largest member so the biggest airframe is always cleared.
    """
    sizes = [f for f in (footprints or []) if f]
    if not sizes:
        return 15.0  # legacy ADR-0010 fixed spacing
    return _BASE_SPACING_M + _FOOTPRINT_CLEARANCE * max(sizes)


def transit_layers(members, *, base_alt: float, gap: float = LAYER_GAP_M) -> dict:
    """Assign each unit a distinct transit altitude layer (ADR-0018).

    `members`: [(sysid, lat, lon), ...]. Returns {sysid: layer_alt}. Layers are base_alt + k*gap
    with k unique per unit, assigned by ascending sysid so the result is deterministic and
    independent of input ordering. No two units share a layer.
    """
    ordered = sorted({m[0] for m in members})
    return {sysid: base_alt + k * gap for k, sysid in enumerate(ordered)}


def grid_formation(members, target, *, spacing: float = 15.0, alt_layer: float = 5.0,
                   footprints=None):
    """members: [(sysid, lat, lon), ...]; target: (lat, lon, alt).

    `footprints`: optional {sysid: footprint_m}. When given, grid spacing scales with the group's
    largest footprint (ADR-0018), overriding the `spacing` default; omitting it keeps the legacy
    fixed spacing.

    Returns {sysid: (lat, lon, alt)} — the per-unit *arrival cell* (the alt is the cell's arrival
    altitude). Transit layering is a separate concern (`transit_layers`).
    """
    tlat, tlon, talt = target
    members = sorted(members, key=lambda m: m[0])  # deterministic slot assignment
    n = len(members)

    if footprints is not None:
        spacing = footprint_spacing(footprints.get(m[0]) for m in members)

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
