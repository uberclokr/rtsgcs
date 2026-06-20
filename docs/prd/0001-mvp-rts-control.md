# PRD: RTSGCS MVP — RTS-style multi-UAV control (copters, simulation)

## Problem Statement

An operator commanding several UAVs at once needs to control them with the speed and fluency of a
real-time strategy game — select a group, point, and they go — not the one-vehicle-at-a-time,
form-heavy workflow of traditional ground control software. The prior iteration (now `reference/`)
proved the hard plumbing (3D-globe rendering, multi-vehicle MAVLink/UDP, live telemetry) but never
delivered that interaction layer, and accreted ad-hoc. The operator still cannot fluidly select
units, group them, issue orders by keyboard/right-click, fan a group into a deconflicted formation,
or queue a path.

## Solution

A ground control station where the operator selects own-faction units on a Cesium 3D globe and
issues **orders** using RTS conventions — box/modifier selection, control groups, keyboard
shortcuts, and right-click — while the system owns the choreography and spatial deconfliction. A
backend **order executor** turns each high-level order into the right MAVLink sequence and reports
status back; the globe shows each unit's lifecycle, true AGL, and selection state. The MVP is
copter-only and runs against simulation, but is built so VTOL, real airframes, and the safety gate
drop in later without rework.

## User Stories

1. As an operator, I want to single-click a unit on the globe to select it, so that I can act on one unit.
2. As an operator, I want to box-drag to select every unit in a region, so that I can grab a group fast.
3. As an operator, I want shift-click to add a unit to my selection, so that I can build a group incrementally.
4. As an operator, I want ctrl-click to toggle a unit in/out of my selection, so that I can fine-tune a group.
5. As an operator, I want a select-all and a deselect (click empty space), so that I can reset my selection quickly.
6. As an operator, I want only commandable own-faction units to be command-selectable, so that I never accidentally try to order a contact I can only observe.
7. As an operator, I want clear visual feedback (selection rings) on selected units, so that I always know what I'm about to command.
8. As an operator, I want to assign my current selection to a control group with Ctrl+1–9, so that I can recall it instantly.
9. As an operator, I want to press 1–9 to reselect a saved control group, so that I can switch between groups without re-selecting.
10. As an operator, I want a double-tap of a control-group key to focus the camera on that group, so that I can jump to my units.
11. As an operator, I want to issue Launch to selected grounded units, so that they arm, take off, and become airborne in one order.
12. As an operator, I want a Move order on grounded units to prompt "N grounded — Launch them?" instead of silently arming, so that I never arm a unit by a casual click.
13. As an operator, I want to right-click a location to Move the selected airborne unit there, so that I can reposition it instantly.
14. As an operator, I want a group Move to fan the units into a deconflicted grid (spread + altitude layers), so that they don't converge on one point.
15. As an operator, I want the formation oriented to the travel direction, so that the group faces where it's going.
16. As an operator, I want a new movement order to immediately override a unit's current order, so that I stay in control like in an RTS.
17. As an operator, I want to shift-right-click to queue a waypoint chain, so that I can plan a multi-point path.
18. As an operator, I want the queued path drawn on the globe, so that I can see the planned route.
19. As an operator, I want each unit to advance its chain point-by-point on arrival, so that it follows the route without my intervention.
20. As an operator, I want a Stop order that cancels the current order and holds position, so that I can halt a unit immediately.
21. As an operator, I want a Loiter/Hold order, so that an airborne unit maintains its position on command.
22. As an operator, I want an RTL order, so that a unit returns to its launch point and lands.
23. As an operator, I want a Land order, so that a unit descends and lands at its current position.
24. As an operator, I want a Disarm order, so that I can safely disarm a unit.
25. As an operator, I want keyboard shortcuts for the common orders, so that I can command at speed without hunting menus.
26. As an operator, I want each unit's lifecycle state (Grounded/Launching/Airborne/Returning/Landed) visible, so that I know which orders are valid.
27. As an operator, I want each unit's order status reflected in the UI, so that I can see what it's currently doing.
28. As an operator, I want each unit's true AGL shown (GCS-computed from terrain beneath it), so that I trust the altitude readout over varied terrain.
29. As an operator, I want my in-flight orders to survive a browser refresh, so that reloading the UI never strands airborne units mid-order.
30. As an operator, I want an RTS camera (WASD/edge-scroll pan, follow-selected), so that I can move around the battlefield naturally.
31. As an operator, I want a minimap I can click to navigate, so that I can jump across the map quickly.
32. As an operator running in simulation, I want a unit that flies into terrain to be auto-disarmed, so that a sim crash is handled — knowing this never applies to a real airframe.

## Implementation Decisions

- **Backend-driven order executor** (ADR-0003): a per-unit executor owns stateful order execution
  (Launch choreography, formation expansion, GUIDED chain sequencing). The frontend sends
  high-level **order** intents and renders status; it does not sequence MAVLink itself.
- **Intent-based WebSocket protocol** (ADR-0007): high-level orders inbound; telemetry + per-unit
  order-status outbound.
- **Orders execute as GUIDED-sequenced gotos** (ADR-0008): chains advance goto-by-goto on
  telemetry-detected arrival; a new movement order overrides the current one (shift queues).
- **Group Move expands to a one-shot grid formation** (ADR-0010): per-unit deconflicted goals =
  auto-oriented grid offsets + distinct altitude layers; no mutual avoidance, no station-keeping.
- **Faction/commandable in the entity model from day one** (ADR-0011): only own-faction units are
  rendered/commandable now; ADS-B deferred.
- **Copter-only behind a per-class choreography seam** (ADR-0012): the executor selects
  choreography by vehicle class; only ArduCopter is implemented; VTOL is the next milestone.
- **GCS is the AGL/terrain authority** (ADR-0002): per-unit AGL = unit MSL − Cesium terrain height
  beneath it; no automatic terrain-following yet.
- **Safety model** (ADR-0009): explicit Launch, no silent arm; an order-pipeline safety-gate seam
  transparent in sim. **Terrain-crash auto-disarm is sim-only** (ADR-0005).
- **Modules:** backend `order executor`, pure `formation` expansion, `intents`/order-status schema,
  telemetry bridge (listener slot vs cached `target_system`, ADR-0004; parameterized unit count,
  ADR-0006); frontend framework-free `selection`, `control-group`, and `intent-builder` modules
  plus the Cesium viewer. No specific file paths — see the repo layout in the plan.

## Testing Decisions

- **Test external behavior, not implementation.** Assert what an order *does* (emitted MAVLink /
  resulting goals / lifecycle transitions / order-status), not internal call shapes.
- **Three approved seams:** (1) the backend order-executor in-process — intent + scripted telemetry
  in, mocked-MAVLink + status out (covers Launch, Move, formation, chains, override, verbs);
  formation geometry tested directly as a pure function beneath it. (2) Frontend pure-logic modules
  (selection, control-group, intent-builder) with Vitest. (3) Full-stack E2E with Playwright +
  `mock_drone` for Cesium rendering and real interaction (box-select, right-click order, drawn paths).
- **Prior art:** greenfield (the reference had no tests); `mock_drone` (ported from the reference)
  is the integration fixture emitting fake telemetry on the UDP ports.

## Out of Scope

VTOL/quadplane, plane, and rover classes; ADS-B / other-faction traffic; MAVLink mission upload +
AUTO; persistent station-keeping formations and selectable formation shapes; GCS-side terrain
*following* (closing the AGL loop); real-hardware enablement and the active safety gate;
multi-operator conflict handling. These are sequenced in the plan's post-MVP roadmap.

## Further Notes

`reference/` is read-only design knowledge — consult, don't import. The MVP targets simulation
(SITL/mock) with copters; every deferred capability has a designed-in seam (per-class choreography,
safety gate, faction/commandable, AGL authority) so it is additive rather than a re-architecture.
Domain vocabulary is defined in `CONTEXT.md`; decisions in `docs/adr/0001–0013`.
