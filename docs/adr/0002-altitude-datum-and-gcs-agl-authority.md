# Altitude datum + GCS-side terrain/AGL authority

We render every unit at absolute MSL on Cesium World Terrain and seed each SITL's flat-ground spawn
altitude (`HOME_ALT`) to the sampled Cesium terrain height, so the geoid-vs-ellipsoid offset never
enters and "take off to N m relative" appears N m above the rendered terrain. The GCS — not the
unit — is the authority for terrain and AGL: it computes each unit's true AGL as (unit MSL − Cesium
terrain height beneath it), because the GCS holds the terrain model and the bandwidth the units
lack onboard.

## Consequences

This makes the datum a *foundation*, not a render trick: GCS-side terrain following (commanding AGL
to hug terrain in real time) becomes an additive future capability built on this AGL computation,
rather than a re-architecture.
