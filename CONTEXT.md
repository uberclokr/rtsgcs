# RTSGCS

A web Ground Control Station that controls MAVLink UAVs (and later rovers) with a real-time
strategy game's interaction model — select units on a Cesium 3D globe and issue orders — over a
high-bandwidth ground link. This glossary is the project's ubiquitous language; use these terms in
issues, tests, and code.

## Units & factions

**Unit**:
Any entity rendered on the globe, whether we command it or merely observe it.
_Avoid_: drone, aircraft, vehicle (use these only for real-world hardware, not the on-globe entity)

**Own-faction unit**:
A MAVLink vehicle we control. Selectable *and* commandable.
_Avoid_: friendly, ally, our drone

**Other-faction unit**:
An air-traffic contact (e.g. ADS-B-sourced) shown for situational awareness. Selectable for info
but **never** commandable.
_Avoid_: enemy, bogey, traffic

**Vehicle class**:
The behavioural family of an own-faction unit — copter, quadplane/VTOL, plane, rover — which
determines its Launch choreography. A quadplane reports as a plane and is distinguished by `Q_ENABLE`.
_Avoid_: vehicle type, airframe type, MAV_TYPE

## Unit lifecycle

**Lifecycle**:
The state an own-faction unit is in: `Grounded` → `Launching` → `Airborne` → `Returning` →
`Landed`. Which orders are valid depends on the current state.
_Avoid_: status, phase

## Orders

**Order**:
A high-level intent the operator issues and the system executes statefully (e.g. Launch, Move,
Waypoint-chain, RTL). Distinct from the low-level MAVLink messages emitted to fulfil it.
_Avoid_: command, instruction, mission

**Launch**:
The order that takes a Grounded unit to Airborne (arm → set mode → take off). Never triggered
silently by a Move.
_Avoid_: arm, takeoff, start

**Move**:
The order to send an Airborne unit to a position. On a Grounded unit it does not arm — it prompts
to Launch first.
_Avoid_: goto, fly-to, navigate

**Formation**:
The spatial arrangement a *group* Move expands into — each unit gets its own deconflicted goal (a
horizontal offset around the target plus a distinct altitude layer). A group Move never sends every
unit to one identical point.
_Avoid_: spread, scatter, group goto

**Waypoint chain**:
An ordered sequence of Move targets queued for a unit (shift-issue), executed point-by-point.
_Avoid_: route, path, mission, flight plan

**Override**:
The rule that issuing a new movement order immediately cancels and replaces a unit's current order,
including an in-flight waypoint chain. Holding shift opts out (it queues instead).
_Avoid_: interrupt, preempt

**Stop**:
The order that cancels the current order and holds position (loiter). A soft abort.
_Avoid_: halt, hold, pause

**Loiter**:
The order (and held state) of an Airborne unit maintaining its current position.
_Avoid_: orbit, hover, hold

**RTL**:
The order to return to the launch point and auto-land there.
_Avoid_: return home, go home, recall

**Land**:
The order to descend and land at a unit's current position; the flight controller and onboard
LiDAR handle the final touchdown.
_Avoid_: land-in-place, set down

## Execution & safety

**Order executor**:
The authority that owns a unit's in-flight order — expanding formations, running the Launch
choreography, and advancing waypoint chains as the unit reports progress. Survives operator-client
reloads.
_Avoid_: command sequencer, choreographer, controller

**Safety gate**:
The single point in the order pipeline where an order can be vetted, blocked, or required to
confirm before reaching a unit. Transparent for simulated units; the enforcement point for real
airframes.
_Avoid_: validator, guard, interlock

**Sim / real**:
Whether a unit is simulated (SITL/mock) or a real airframe. Gates simulation-only behaviour such as
terrain-crash auto-disarm, which must never act on a real airframe.
_Avoid_: fake/live, test/prod

## Terrain & altitude

**AGL**:
A unit's height above ground level, computed *by the GCS* as its MSL altitude minus the Cesium
terrain height beneath it — because the GCS, not the unit, holds the terrain model.
_Avoid_: altitude, relative_alt, height

**Terrain authority**:
The principle that the GCS is the source of truth for terrain and AGL (it has the terrain model and
the bandwidth the units lack), and the foundation for future GCS-side terrain following.
_Avoid_: terrain service, elevation source
