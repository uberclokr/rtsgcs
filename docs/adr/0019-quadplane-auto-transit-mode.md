# Quadplane Move picks transit mode automatically by distance

A quadplane Move selects its transit mode by distance: under a configurable
`VTOL_TRANSIT_THRESHOLD` it hover-translates in multirotor (and can stop or hold anywhere); beyond
it, it **transitions to fixed-wing** for an efficient cruise, then transitions back to VTOL to
arrive, hold, or land. This stays one operator click and mirrors real quadplane operations — you do
not hover across kilometres, nor transition for a short reposition.

This rides the per-class choreography seam (ADR-0012). Plane (no hover and no land-in-place; LOITER
orbits a point to hold) and rover (2-D, no takeoff) are separate vehicle classes with their own
quirks and slices.
