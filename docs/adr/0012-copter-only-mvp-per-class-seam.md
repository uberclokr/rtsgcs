# Copter-only MVP behind a per-class choreography seam; VTOL is Milestone 2

The order executor selects its Launch choreography by vehicle class, but the MVP implements only
ArduCopter — the per-class seam exists from day one while keeping the executor and its tests lean
during the rebuild. Quadplane/VTOL (the bulk of the real fleet, detected via `Q_ENABLE`, using VTOL
takeoff) is the immediate next milestone; plain plane and rover follow. The reference already
documents each class's exact modes and timings, so adding them is additive and low-risk.
