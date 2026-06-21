# PRD: RTSGCS Phase 2 — sim-rich RTS depth (classes, infrastructure, in-app sim)

## Problem Statement

The MVP (PRD-0001) delivered the core RTS interaction layer — select, group, order, formation,
waypoint chains, camera — but only for copters, against a deliberately thin simulation, with no way
to manage that simulation from the app itself. The result is fluent to *operate* but shallow to
*run*: every sim unit is an identical quad spawned by an external script, moving by an unrealistic
easing rule, over an empty world with no real-world context. An operator cannot stand up a mixed
fleet without the terminal, cannot trust the way units move, cannot fly the VTOLs that make up most
of the real fleet, and has nothing on the globe to act *against*. Phase 2 makes the simulated
experience deep, fluid, and credible — the foundation a later phase needs before real hardware and
autonomy are worth attempting.

## Solution

A ground control station where the operator builds and drops a mixed fleet directly on the globe,
flies copters, quadplanes (with genuine VTOL↔fixed-wing transitions), planes, and rovers through one
order vocabulary, and acts on a world populated with real infrastructure streamed from OpenStreetMap
— orbiting a tower, patrolling between hospitals, locking a gimbal on a substation. Units move on
believable performance profiles and render with true attitude; group moves stay tight but
collision-free; and the whole thing runs on a two-tier simulation (a fast mock by default, optional
SITL for fidelity) managed from an in-app debug menu. Every real-hardware and autonomy seam stays
current, but their implementation is **Phase 3**.

## User Stories

1. As an operator, I want a top-left menu (button or hotkey) to configure the app, so that I am not
   editing scripts or env vars to change behaviour.
2. As an operator, I want to queue sim units of a chosen vehicle class in a build menu and click the
   globe to drop them, so that I can stand up a fleet without the terminal.
3. As an operator, I want dropped units to clamp to the ground and spawn disarmed by default, so that
   a casual drop is never an armed aircraft.
4. As an operator, I want to hold the drop to raise an altitude selector and place units in-flight up
   to a configurable maximum (default 120 m AGL), so that I can set up airborne scenarios instantly.
5. As an operator, I want to despawn units one-by-one or in batches from the menu, so that I can tear
   a scenario down as easily as I built it.
6. As an operator, I want sim units to accelerate and cruise at believable speeds for their class, so
   that the simulation reflects how the real fleet flies (no more snap-to-target).
7. As an operator, I want to choose between the fast mock substrate and full SITL, so that I can
   trade speed for firmware fidelity when I need genuine VTOL transitions.
8. As an operator, I want SITL units to show an `Initializing` state while their EKF settles, so that
   a booting unit never looks hung.
9. As an operator, I want each unit to render as a class-appropriate 3-D glyph (X-frame copter,
   fixed-wing dart) oriented by its real roll/pitch/yaw, so that I can read attitude at a glance.
10. As an operator, I want a persistent cruise altitude per unit/group, set by a HUD control or a
    hold-drag, so that a plain Move flies to a level I chose rather than a fixed default.
11. As an operator, I want a tap of right-click to issue a Go-to at that cruise altitude, so that
    routine repositioning stays one quick gesture.
12. As an operator, I want holding right-click to raise a radial action menu (chosen on release),
    context-sensitive to what's under the cursor, so that every targeted action shares one idiom.
13. As an operator, I want empty-terrain hold actions (Loiter-here, Focus-POI), so that I can hold a
    point or frame an area without an aircraft target.
14. As an operator, I want animated destination markers and drawn multi-segment path lines, so that I
    can see at a glance what each unit has been ordered to do.
15. As an operator, I want to fly quadplanes, with the system choosing multirotor hover for short
    Moves and a fixed-wing transition for long ones, so that VTOLs fly efficiently from one click.
16. As an operator, I want to fly fixed-wing planes (which orbit to hold and cannot land in place) and
    rovers (2-D, no takeoff), so that the whole fleet is commandable through one vocabulary.
17. As an operator, I want the system to recognize an airframe's performance from a few polled params
    (not a full dump), so that real units fly on their own tuning, not a guess.
18. As an operator, I want group Moves to space units by their footprint and keep them on distinct
    altitude layers through transit, so that large airframes stay tight but never collide.
19. As an operator, I want real-world infrastructure (hospitals, towers, substations, power lines,
    emergency services) streamed onto the globe as RTS structures, so that there is a world to act on.
20. As an operator, I want to target a structure for Orbit, Patrol, or Gimbal-lock via the radial
    menu, so that my units can patrol and observe real-world points of interest.
21. As an operator, I want a gimbal-lock to draw a sightline and point the unit at its target, so that
    I can see and direct observation even though there is no video feed yet.
22. As an operator in the field, I want infrastructure cached and a configurable terrain/imagery
    provider, so that the GCS degrades gracefully where internet access is limited.
23. As an operator, I want to rebind my keyboard shortcuts, so that the controls fit my hands (Gitea
    #12).

## Implementation Decisions

- **Two-tier sim substrate** (ADR-0014): a richer `mock_drone` is the default, fast/deterministic
  substrate; ArduPilot SITL is the optional high-fidelity tier for genuine transitions.
- **Altitude reconciliation** (ADR-0015, refining ADR-0002/0005): the GCS stays the sole terrain
  authority; SITL `HOME_ALT` is dynamically seeded from a Cesium terrain sample at the spawn point;
  transit terrain-following is Phase 3 and the sim-only crash-disarm is the net.
- **Backend sim orchestrator + build-and-drop spawn** (ADR-0016): a backend authority spawns/despawns
  via mock/sitl drivers; the operator queues units and clicks to drop (ground-disarmed, or hold for
  in-flight up to `DRONE_MAX_HEIGHT`); in-flight spawn is substrate-honest.
- **Airframe performance profile** (ADR-0017): one hybrid `Profile` per unit — authored catalog
  defaults plus the footprint, with polled params overriding speed/accel — feeding mock dynamics,
  separation, and recognition.
- **Size-aware group pathing** (ADR-0018, refining ADR-0010): footprint-scaled grid spacing plus
  altitude-layer transit separation; no reactive avoidance.
- **Quadplane auto transit-mode** (ADR-0019, on the per-class seam ADR-0012): hover for short Moves,
  transition to fixed-wing for long ones; plane and rover are separate classes.
- **Right-click idiom** (ADR-0020): tap = Go-to at cruise altitude; hold = radial menu chosen on
  release, context-sensitive; the menu is a shared primitive.
- **Infrastructure as targetable other-faction entities** (ADR-0021, extending ADR-0011): backend
  Overpass ingestion of typed entities, semantic layer first.
- **Gimbal depth** (ADR-0022): targeting relationship + sightline + MAVLink seam; live video deferred.
- **Caching** (ADR-0023): cache open OSM; pluggable terrain/imagery provider seam; never proxy Cesium
  Ion.
- **Attitude telemetry + procedural glyphs** (ADR-0024): decode `ATTITUDE`; render code-built 3-D
  primitives oriented by roll/pitch/yaw.
- **Cruise altitude** is persistent per-selection state (HUD + hold-drag), captured in `CONTEXT.md`.

## Testing Decisions

The three approved seams from ADR-0013 carry forward unchanged:
- **Backend in-process** — the order executor and sim orchestrator with scripted telemetry in,
  mocked-MAVLink/status out: covers per-class choreography (VTOL transitions, plane, rover), profile
  dynamics, size-aware separation, spawn/despawn lifecycle, and recognition. Formation and profile
  geometry are tested as pure functions beneath it.
- **Frontend pure-logic** (Vitest) — cruise-altitude state, the radial-menu gesture/selection logic,
  spawn-request construction, and infrastructure target selection, with no Cesium.
- **Full-stack E2E** (Playwright + `mock_drone`) — build-and-drop spawn, the radial menu, attitude
  glyphs, and infrastructure targeting, with the **visual-verify** step (`screenshot.mjs`) extended
  per frontend-touching slice; a passing build never counts as proof a render is correct.

## Out of Scope (Phase 3)

Mission upload + AUTO (fire-and-forget autonomy); GCS-side transit **terrain-following** (closing the
AGL loop); the **active** safety gate and real-hardware enablement; multi-operator conflict handling;
**live gimbal/FPV video**; passive 3-D building context (Cesium OSM Buildings / photorealistic tiles)
and the richer multi-rival-faction framing. Each has a seam kept current in Phase 2, so it remains
additive.

## Further Notes

`reference/` is read-only design knowledge (per-class modes/timings, `Q_ENABLE` detection,
`run_podman_sitl.sh` seeding) — consult, don't import. Domain vocabulary is in `CONTEXT.md`;
decisions in `docs/adr/0014`–`0024` build on `0001`–`0013`. The backlog is sequenced quick-wins-first
as Gitea issues; the keybinds story reuses the existing issue #12.
