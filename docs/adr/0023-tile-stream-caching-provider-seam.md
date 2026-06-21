# Caching: cache open OSM data; pluggable provider seam, never proxy Cesium Ion

Open OpenStreetMap infrastructure (ODbL) is cached freely by the backend (ADR-0021). Terrain and
imagery are **not**: Cesium Ion's terms forbid proxying or caching its tiles, which are exactly the
assets one would most want offline. So offline capability comes from a **pluggable terrain/imagery
provider seam** — default Cesium Ion online, configurable to an **external tile-server URL** that
points at a self-hostable open tileset — rather than from a caching proxy.

This keeps Phase 2 licence-clean while leaving a clear path to field/offline use. Standing up a full
self-hosted open terrain set is follow-on work behind the seam.
