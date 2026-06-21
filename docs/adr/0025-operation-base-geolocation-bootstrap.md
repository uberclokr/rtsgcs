# Operation base established from the first client's geolocation

An **operation** is a session anchored to a single **base of operation** — the geographic origin
that sim spawn, terrain seeding, and infrastructure ingest all center on. Previously this was a
fixed configured location; it is now **established dynamically from the first connecting client's
browser geolocation** when a new operation starts.

- **Who sets it:** the **first client to connect when no operation is active** supplies its
  Geolocation position; the backend records it as the operation base and **holds it for the
  operation's lifetime**. Later clients **join** the existing operation — they do not move the base.
- **Fallback:** browser Geolocation needs user permission and a secure context, and
  headless/CI/visual-verify has neither. When geolocation is denied or unavailable, the base
  **falls back to a configured default location** (the prior fixed config) and the source used is
  **logged**. The base is also **explicitly overridable** (config or an operator action), so dev,
  tests, and visual-verify stay deterministic and never depend on real GPS.

This is a **cross-cutting** concept, not an infrastructure detail, which is why it is its own ADR:

- **Sim spawn (ADR-0016)** drops units around the operation base.
- **Terrain seeding (ADR-0015)** samples Cesium terrain at the operation base / spawn points; the
  base being dynamic is the natural extension of "dynamic spawn seeding."
- **Infrastructure ingest (ADR-0021)** queries Overpass within a radius of the operation base.

Each of those ADRs references this one rather than re-deriving where "base" comes from.
