# Attitude telemetry and procedural 3-D unit glyphs

To show roll and pitch — not just heading-over-ground — the backend subscribes to and decodes the
MAVLink `ATTITUDE` message (and `mock_drone` emits it), adding attitude to the unit model. Units
render as **procedural 3-D primitives built in code** — an X-frame with a front chevron for copters,
a dart for fixed-wing — oriented by the full attitude quaternion.

Primitives were chosen over the alternatives: camera-facing 2-D billboards (the reference's approach)
**cannot** depict roll or pitch, and glTF models need a sourced/licensed asset pipeline and tend to
read less "clean HUD" than simple primitives. This makes the attitude-telemetry extension a
prerequisite of the unit-glyph slice.
