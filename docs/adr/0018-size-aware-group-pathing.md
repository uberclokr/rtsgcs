# Size-aware group pathing: footprint spacing + altitude-layer transit

A group Move's grid (ADR-0010) is scaled by each unit's footprint (ADR-0017), and units **climb to
their distinct altitude layer before translating and hold it through transit** — so vertical
separation guarantees no collision however tight the horizontal paths are. We deliberately add **no
reactive inter-unit collision avoidance**: it overlaps ArduPilot's onboard avoidance, is stateful
and heavy, and would be its own milestone. This keeps "tight but safe" group movement inside the
existing one-shot GUIDED model.
