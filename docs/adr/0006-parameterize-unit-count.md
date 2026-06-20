# Unit count is parameterized, not hardcoded

The number of units and their UDP listener ports are driven by configuration (`NUM_DRONES` + a
derived port range), not the reference's hardcoded 6. This was a real reference limitation (six
ports baked into the listener loop and the mock); making count configurable from the start avoids a
later rework when scaling the swarm.
