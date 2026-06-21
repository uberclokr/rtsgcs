# Airframe performance profile: hybrid catalog with param override

Each unit carries one performance `Profile` (cruise/accel/climb, turn radius, footprint) consumed by
three things: mock flight dynamics (ADR-0014), formation separation (ADR-0018), and airframe
recognition. The profile is a **hybrid** — an authored per-class/model catalog supplies defaults
and, critically, the **footprint**, while polled ArduPilot params **override** the speed/accel
fields for real or SITL units.

Targeted polling makes recognition cheap: `PARAM_REQUEST_READ` fetches one parameter by name (as the
reference does for `Q_ENABLE`), with no full param dump. But size/footprint has **no** ArduPilot
parameter, so it must be authored — which is precisely why a params-only model cannot drive
size-aware pathing, and why the catalog is necessary rather than merely convenient.
