# Infrastructure as targetable other-faction entities, semantic layer first

Real-world infrastructure is ingested from **OpenStreetMap via the Overpass API by the backend** —
which queries, caches, and serves typed entities over the existing protocol so every operator sees
the same world — and rendered as targetable "RTS structures." These extend the faction model
(ADR-0011): an **`infrastructure` faction** that is `commandable=false` but carries a new
**`targetable`** attribute — never commanded, but a valid *target* of your units' orders (Orbit,
Patrol, Gimbal-lock).

v1 is the **semantic layer only** — typed, individually pickable entities (hospital, tower,
substation, power line, emergency service). Passive 3-D building context (e.g. Cesium OSM Buildings
or photorealistic tiles) is a later epic, because a baked mesh cannot be picked semantically and so
enables no orders. The richer "multiple rival RTS factions" framing is likewise deferred.
