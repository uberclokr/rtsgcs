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

## Provider (v1): OpenStreetMap / Overpass only

OSM/Overpass covers every v1 target category in one query and one format (GeoJSON), with no API
key. The research spike (`docs/research/gis-infrastructure-apis.md`) also cataloged supplementary
sources — OurAirports, FAA Airport Data, FAA Digital Obstruction (aviation-grade obstacle heights),
OpenCellID, HIFLD — that give richer/more authoritative detail. These are **deferred**: each is a
separate ingest path and schema mapping, and they add *enrichment*, not new capability. They are
reachable later behind the provider seam (ADR-0023); we expect to supplement or cherry-pick
features from them once v1 is proven.

## Entity hierarchy

Generalizing the ADR-0011 seam (faction/commandable "from day one" to avoid a selection-model
rewrite), entities form a class hierarchy:

- **`Entity`** (base) — the GCS-level handle every selectable/targetable thing shares.
- **`Unit`** — mobile, polled, telemetry-bearing (sysid, mode, is_sim, …).
- **`Structure`** — static point or footprint (hospital, substation, tower).
- **`Connector`** — static line geometry (power line).

The **base `Entity` carries only what v1 exercises**: `id`, `faction`, `commandable`, `targetable`,
`geometry`. RTS mechanics floated during design — **health** and **line-of-sight visibility** — are
**deliberately deferred** to the epic that needs them (same discipline as ADR-0011's deferral of
ADS-B). The hierarchy itself is the cheap seam; the mechanics are not built speculatively.
Per-subclass dynamic state stays on the subclass (units already express it via telemetry/order
status, ADR-0007); infrastructure has none in v1.

## Taxonomy & schema

**Taxonomy (v1):** the named set above, under a **two-level** classification — a coarse `category`
(`medical`, `emergency_service`, `power`, `comms`) and a finer `type` (`hospital`, `police`,
`fire_station`, `substation`, `tower`, `power_line`). Rendering/filtering group by category;
targeting is type-specific. Adding categories later is pure data (a tag→type row + an icon).

**Schema** is a **clean typed contract**, not the raw OSM tag soup:

- **`id`** — a stable string namespaced by source: `own:3` for a unit (sysid 3), `osm:way/12345` /
  `osm:node/678` for infrastructure. One ID space lets selection, targeting (Slice 23), and
  order-status reference any entity uniformly. Units keep `sysid` as a `Unit`-only field for MAVLink
  addressing; `id` is the GCS-level handle.
- **`geometry`** — a **discriminated** field:
  - `{ kind: "point",     lat, lon }` — Structure as icon
  - `{ kind: "footprint", ring: [[lat,lon], …] }` — Structure as polygon
  - `{ kind: "path",      vertices: [[lat,lon], …] }` — Connector (power line)
- **carried fields** — `category`, `type`, `name` (nullable, OSM `name`), `geometry`, `height_m`
  (nullable, parsed from OSM `height`/`building:levels`). **All other OSM tags are dropped at
  ingest.** Extensibility is the provider seam and a one-line mapper widening, never a tag
  passthrough the frontend could couple to.

## Geometry normalization (robustness)

OSM returns shapes messier than the three kinds — relations/**multipolygons**, polygons with
**holes**, `GeometryCollection`s. These are **normalized to the three kinds at ingest**, behind the
clean contract, so the frontend never receives anything it cannot draw and the targeting math
(Slice 23) always gets a simple centroid/extent:

- polygon-with-holes → outer ring as `footprint` (holes dropped in v1)
- multipolygon / relation → largest part's outer ring as `footprint`
- degenerate/unparseable → **skip and log** (no silent drops; count what was discarded)

`geometry.kind` is an **open discriminated union**: emitting a richer kind later (e.g. a true
`multipolygon`) is a non-breaking widening, not a schema break.

## Rendering fidelity & altitude datum (v1)

Infrastructure is ground-anchored, so it **dodges the drone altitude-datum trap** (ADR-0002/0015):
it renders via Cesium **clamp-to-terrain** with **relative** extrusion and never specifies an
absolute MSL altitude, so the geoid-vs-ellipsoid offset never enters. OSM `height_m` is
height-above-ground — exactly what relative extrusion wants.

- **`Structure`** → a category **icon at the centroid, always** (the pickable semantic anchor;
  targeting locks onto this centroid). Plus, where `height_m` exists, a translucent **extruded
  footprint** for spatial/collision context. No `height_m`: footprint → flat outline; point-only →
  just the icon. Heights are never fabricated (a category-default-height table is a clean later
  enhancement behind the mapper).
- **`Connector`** → a **clamped polyline**. v1 does not model wire sag/pylon height; it is a
  targetable line.

So v1 is **icons + lines, with real extrusions where OSM gives us height** — semantic-first, with
genuine 3-D where it is free and honest.

## Geographic scope (v1) and ingest

Ingest is centered on the **operation base** (see ADR-0025 — established from the first connecting
client's geolocation). v1 fetches a **modest configurable radius** (~10–15 mi) around that base,
**fetched once + disk-cached**, and serves it as an `infrastructure_snapshot`. On a cache miss with
Overpass unreachable, v1 serves an **empty set and logs it** — startup never blocks on a third-party
API.

The **target** is "everything within ~100 mi of the base," but a 100-mile bbox cannot be a single
Overpass query (timeout/memory caps; the research's own caveat). The full radius arrives via
**tiled** background fetching in Slice 24 (ADR-0023), behind the same disk cache; the radius is a
config value, so 15 mi → 100 mi is config + the Slice 24 tiler, not a rewrite.
