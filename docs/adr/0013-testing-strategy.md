# Testing strategy

The reference had no test framework; this rebuild is test-driven. Backend: `pytest` +
`pytest-asyncio`, with executor logic (formation expansion, lifecycle transitions, chain
sequencing, override) written as pure functions tested first, and `mock_drone.py` as an integration
fixture emitting fake telemetry on the UDP ports. Frontend: Vitest + React Testing Library for
hooks/logic (selection, control groups, intent building) and Playwright for end-to-end against the
running app + mock drones; Cesium-heavy rendering is verified manually/E2E, not unit-tested.
Establishing the test harness is itself a foundational decision because the TDD procedure depends
on it and moving order execution server-side (ADR-0003) was justified partly by its testability.
