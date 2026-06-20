# Backend-driven order executor (reverses the reference)

Stateful order execution — the Launch choreography, formation expansion, and GUIDED waypoint-chain
sequencing — lives in a per-unit backend **order executor**; the frontend only sends high-level
intents and renders order status. This **reverses the reference's deliberate choice** to keep
command sequencing in the browser.

## Considered Options

- *Frontend-driven (reference)*: simplest, reused existing patterns — but a tab refresh/close
  abandons a half-flown chain across the swarm, multiple clients conflict, and the safety gate
  would live in the fragile client.
- *Backend-driven (chosen)*: survives UI reloads, single source of truth across clients, the
  natural home for the safety gate, and unit-testable with pytest (which the TDD procedure needs).
