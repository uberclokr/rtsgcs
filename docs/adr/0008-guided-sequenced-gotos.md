# Orders execute as GUIDED-sequenced gotos, not mission upload

Multi-waypoint orders are executed by holding the queue in the order executor and advancing
goto-by-goto on telemetry-detected arrival, staying in GUIDED mode — rather than uploading a
MAVLink mission and flying it in AUTO.

## Considered Options

- *GUIDED-sequenced (chosen)*: matches the immediate, mutable RTS order model (a new order instantly
  overrides), reuses the single-goto primitive, far simpler to build and test. Trade-off: the GCS
  drives advancement, so on link loss a unit loiters at its current target (ArduPilot failsafe
  covers real link loss).
- *Mission upload + AUTO*: survives GCS disconnect and offloads to the FC, but adds the full mission
  protocol and an AUTO/GUIDED split, and editing a chain means re-upload. Deferred to a later
  milestone for fire-and-forget autonomous patrols.
