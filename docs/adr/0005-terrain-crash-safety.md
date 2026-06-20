# Terrain-crash auto-disarm is simulation-only

Because SITL is flat-earth and has no terrain model, terrain-collision detection lives in the GCS:
a unit that drops below the sampled Cesium terrain (after first clearing it on takeoff) is
force-disarmed. This **only ever runs for simulated units** (`is_sim`-gated); a real airframe is
never auto-disarmed on a GCS-vs-onboard terrain-model discrepancy. The guard is load-bearing
safety, not an optimization — do not remove it.
