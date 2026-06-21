# Backend sim orchestrator with an RTS build-and-drop spawn model

Simulated units are created and destroyed by a **backend sim orchestrator**, not external scripts.
It allocates listener slots/ports from the parameterized pool (ADR-0006) and dispatches to a driver
chosen by substrate (ADR-0014): `mock` (an in-process unit) or `sitl` (`podman run` /
`podman rm -f`, lifting `run_podman_sitl.sh` server-side).

Units are dropped around the **operation base** (ADR-0025), the session origin established from the
first connecting client's geolocation.

The operator builds a queue of units in an RTS-style menu and **clicks the globe to drop them**: a
tap drops them clamped to the ground and **disarmed**; holding raises an altitude selector to drop
them **in-flight** up to `DRONE_MAX_HEIGHT` (AGL, default 120 m). In-flight spawn is
**substrate-honest** — a mock unit appears instantly at altitude, armed and holding (LOITER, for
copters and fixed-wing alike), whereas a SITL unit boots grounded and auto-runs the
launch-to-altitude choreography (`Initializing → Launching → Airborne`). The gesture is identical;
only the physics differ.
