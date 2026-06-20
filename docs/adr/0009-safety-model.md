# Safety model: sim-now / real-later via a safety gate, explicit Launch, no silent arm

The MVP targets simulation, but the order pipeline includes an explicit **safety gate** seam
(transparent in sim) so real-hardware confirmation/abort/failsafe drops in later without rework;
real-airframe protection otherwise leans on ArduPilot FC-level safety. **Launch is an explicit,
first-class order** — a casual Move never silently arms a Grounded unit (it prompts to Launch).
This deliberately sacrifices some pure-RTS one-click immediacy for a defensible safety story.

## Consequences

Layered real-world safety holds beneath the software: units are staged in a people-free area and
have hardware safety switches a physical operator must enable, so software Launch can *request* but
never *force* a real airframe to arm.
