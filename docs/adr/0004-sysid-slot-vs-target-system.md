# Listener-slot sysid is distinct from the MAVLink target_system

Each unit gets a fixed listener slot (`sysid` 1..N, mapped to a UDP port) that the GCS uses to
address it internally, but outbound MAVLink commands must use the `target_system` learned from that
unit's HEARTBEAT and cached per slot — the two are not interchangeable. This is surprising (a
reader would assume the slot number *is* the MAVLink system id) and getting it wrong silently sends
commands to the wrong or no vehicle, so it is recorded deliberately.
