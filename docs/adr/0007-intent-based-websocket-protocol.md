# Intent-based WebSocket protocol

The frontend↔backend WebSocket carries **high-level orders inbound** (Launch, Move, group Move,
Waypoint-chain, Stop, RTL, Land, Disarm) and **telemetry plus order-status outbound** — not raw
single-MAVLink-message commands as in the reference. This follows directly from the backend-driven
executor (ADR-0003): the browser describes intent, the backend owns translation to MAVLink and
reports each unit's execution state back for the UI to render.
