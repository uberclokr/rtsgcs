# Altitude reconciliation: GCS terrain authority + dynamic spawn seeding

The GCS remains the **sole terrain authority** (ADR-0002): SITL stays flat-earth, and its
`HOME_ALT` is **dynamically seeded from a Cesium terrain sample taken at the spawn point** (the
frontend samples and sends it in the spawn request), generalizing the prior hand-maintained
`SPAWN_ALT` table to any location. We deliberately do **not** make SITL terrain-aware. Spawn points
are situated relative to the **operation base** (ADR-0025).

Transit terrain-following is deferred to Phase 3; until then the sim-only terrain-crash auto-disarm
(ADR-0005) is the safety net. The asymmetry is acceptable: terrain rising under a unit drives its
AGL toward zero and disarms it (the dangerous direction, caught), while terrain dropping merely
leaves a unit floating after landing (a cosmetic, sim-only artifact). SITL GPS is synchronized by
construction via `HOME_LAT`/`HOME_LON`, so there is no positional drift — the only cost is EKF
initialization (~30–60 s), surfaced as an `Initializing` lifecycle state.
