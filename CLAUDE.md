# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Status: rebuild in progress (build in `app/`, not `reference/`)

The project is being **rebuilt from scratch under `app/`** (`app/backend`, `app/frontend`) via a
skills-driven workflow. The workspace **root is now a git repo**; `reference/` is the **prior
iteration — read-only design knowledge** (gitignored; consult, don't edit or import). Active design
lives in `CONTEXT.md` (glossary), `docs/adr/` (decisions), `docs/prd/`, and the approved plan; the
MVP backlog is Gitea `phill/rtsgcs` issues #1 (PRD) and #2–#8 (vertical slices).

### Standard implementation loop (per slice)

1. **TDD** at the approved seams — RED → GREEN → refactor, one behavior at a time
   (backend logic via `pytest`; frontend pure logic via Vitest). Run the `tdd` skill.
2. **Visual-verify any frontend/rendering change** — a passing build/Vitest run does NOT prove the
   Cesium globe renders. Finish a frontend-touching slice by running `./scripts/visual-check.sh`
   and **Read the resulting PNG** (the `visual-verify` skill). A frontend slice is not "done"
   until its render has been seen. Extend `app/frontend/scripts/screenshot.mjs` to drive the new
   interaction (e.g. box-select) so the screenshot proves the feature.
3. **Commit on a slice branch** and push; comment status on the Gitea issue.

Run the app locally: `./scripts/dev.sh` (backend :8000, frontend :3002) + `python
app/backend/mock_drone.py` for telemetry. See the `visual-verify` skill for screenshots.

> The sections below describe the **`reference/` prior iteration** — accurate for that code and
> a useful design reference, but the active app is under `app/`.

## Repository layout

The actual application — **RTSGCS, a multi-UAV web Ground Control Station** — lives entirely under `reference/`, which is its own git repository (the working-directory root is *not* a git repo). When working on the app, treat `reference/` as the project root; that is where `README.md`, `backend/`, and `frontend/` are. The root also contains `.agents/skills/` and `skills-lock.json` (agent tooling, unrelated to the GCS app).

- `reference/backend/` — FastAPI + pymavlink bridge (Python)
- `reference/frontend/` — Next.js 16 (App Router) + CesiumJS 3D globe (TypeScript/React 19)
- `reference/backend/docker/` — Dockerfile + entrypoint for ArduPilot SITL containers

`reference/README.md` is the authoritative setup/ops guide. Note one staleness: it describes the backend capturing `home_alt_msl`; the current `main.py` does **not** — AGL comes straight from `GLOBAL_POSITION_INT.relative_alt`, and the SITL spawn altitude is pre-seeded to the Cesium terrain height instead (see "Altitude datum" below).

## Common commands

All paths below are relative to `reference/`.

**Backend** (`backend/`):
```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --port 8000          # serves http://localhost:8000, opens UDP 14551-14556
```

**Frontend** (`frontend/`):
```bash
npm install
npm run dev                            # http://localhost:3000
npm run build                          # production build
npm run lint                           # eslint (eslint-config-next)
```
A Cesium Ion token is required for terrain/imagery to load — copy `frontend/.env.local.example` to `.env.local` and set `NEXT_PUBLIC_CESIUM_ION_TOKEN`. Without it the globe renders blank (401 on tiles).

**SITL drones** (Podman; image build is ~3-4 GB, 20-40 min, one-time):
```bash
cd backend/docker && podman build -f Dockerfile.sitl -t ardupilot-sitl:4.6.3 .
cd backend && bash run_podman_sitl.sh  # start 6 drones (backend must already be running)
podman rm -f drone{1..6}               # stop
```

**Testing the stack without SITL:** `python backend/mock_drone.py` emits fake telemetry for 6 drones on the same UDP ports. `python backend/test_ws.py` is a quick WebSocket connectivity check. There is **no unit-test framework** in this project — verification is manual via these scripts, `podman logs droneN`, and `curl http://localhost:8000/logs/<sysid>`.

VS Code auto-starts the frontend and backend on folder open (`.vscode/tasks.json`).

## Architecture

Data flows: **ArduPilot SITL (×6) → MAVLink/UDP → FastAPI backend → WebSocket/JSON → Next.js/Cesium browser**, with commands flowing back the same path.

### Backend (`backend/main.py`, single file)

- One `asyncio` task per drone (`mavlink_listener`), each a **UDP server** (`udpin:0.0.0.0:1455x`). SITL connects *in* as a client. Blocking `recv_match` runs via `asyncio.to_thread` so it never stalls the event loop.
- `sysid` (1-6) is the *listener slot / port index*, distinct from the MAVLink `target_system` learned from `HEARTBEAT` and cached in `mav_target_sys`. Outbound commands must use the cached `target_system`, not the slot number.
- Telemetry (`GLOBAL_POSITION_INT`, `HEARTBEAT`, `SYS_STATUS`, `PARAM_VALUE`, `COMMAND_ACK`, `STATUSTEXT`) is broadcast to all `/ws` clients via `ConnectionManager.broadcast` (snapshot-iterates and prunes dead sockets).
- **Two WebSocket endpoints:** `/ws` (telemetry out + commands in) and `/ws/console/{sysid}` (per-drone STATUSTEXT; replays a 500-entry in-memory ring buffer on connect, then streams live). STATUSTEXT is also written to `backend/logs/drone_<sysid>.log` and served at `GET /logs/{sysid}`.
- **Reboot detection:** a >10 s regression in `time_boot_ms` (`note_position_time`) clears the cached registration so the next HEARTBEAT re-runs the `[REG]` path and re-requests data streams (a rebooted autopilot won't resume stream rates otherwise).

### Vehicle-type handling (subtle — read the comments before editing)

ArduPilot **QuadPlanes report `MAV_TYPE_FIXED_WING` (1)**, identical to a plain plane — `MAV_TYPE` alone cannot distinguish them. Detection keys off the **`Q_ENABLE` param**, which the backend requests on registration (`param_request_read_send`) so it arrives in `drone.params.Q_ENABLE` without a manual fetch. This drives `is_quadplane()` in the backend and `getVehicleClass()` in `frontend/src/app/page.tsx`.

**Flight-mode numbers differ by firmware** and several were historically wrong; the corrected values (verified against pymavlink `mode_mapping_apm`/`mode_mapping_acm`) are: ArduCopter GUIDED=4 / LOITER=5; ArduPlane GUIDED=15 / LOITER=12; QuadPlane QLOITER=19. See `guided_mode()` / `loiter_mode()` in `main.py`.

### Command sequencing lives in the frontend, not the backend

The backend's command handlers (`ARM`, `TAKEOFF`, `FLY_TO`, etc.) are dumb single-MAVLink-message senders. The **arm → set-mode → takeoff → navigate** choreography (with per-vehicle-class timeouts) is in `sendNavCommand` in `frontend/src/app/page.tsx`. Different classes get different sequences and delays (copter ~6 s, plane ~12 s, quadplane ~15 s with VTOL takeoff). Changing command behavior usually means editing this function, not the backend.

### Altitude datum & terrain-crash safety (the trickiest invariant)

The GCS renders each drone at **absolute MSL** on Cesium World Terrain, not terrain+AGL. To make a "takeoff to N m relative" appear N m above the rendered terrain, **`run_podman_sitl.sh` seeds each SITL's flat-ground spawn altitude (`HOME_ALT`) to the Cesium terrain height** at its spawn lat/lon (`SPAWN_ALT` map). This keeps SITL "MSL" in Cesium's ellipsoidal datum so the geoid-vs-ellipsoid offset never enters. Regenerate `SPAWN_ALT` with `node ../backend/scripts/sample_terrain.mjs` after changing the base location or per-drone offsets. SITL itself has no terrain model.

Because SITL is flat-earth, **terrain-collision detection lives entirely on the frontend** (`CesiumViewer.tsx`): a drone must first clear the surface by `TAKEOFF_CLEAR` (5 m) to count as airborne, then dropping `CRASH_MARGIN` (2 m) below the sampled terrain fires `onCrash` → a force-DISARM. This **only ever runs for simulated drones** — the `is_sim` flag (set from the backend's `SIM_SYSIDS`, default all 6) gates it. Real aircraft are never auto-disarmed on a terrain-model discrepancy; do not remove the `is_sim` guard.

### Frontend state

`useMAVLink` (`frontend/src/hooks/useMAVLink.ts`) owns the single `/ws` connection (auto-reconnects every 2 s), decodes MAVLink scaling (lat/lon ÷1e7, alt ÷1000, hdg ÷100 with a 65535=unknown guard), and exposes `{ drones, connected, logs, sendCommand }`. `page.tsx` is the UI/command shell; `CesiumViewer.tsx` is dynamically imported with `ssr: false` (Cesium needs `window`) and renders all 3D entities (drone glyphs, heading chevrons, altitude tick lines, velocity arrows, box-selection). Cesium static assets are served from `frontend/public/cesium/` via `window.CESIUM_BASE_URL = '/cesium/'`.

`reference/TODO.md` tracks discussed-but-unconfirmed features and known SITL instabilities (FPE/segfaults, intermittent pre-arm failures).

## Agent skills

### Issue tracker

Issues live on the self-hosted Gitea/Forgejo server (`http://192.168.1.36:3000`, repo `phill/rtsgcs`), driven by the `tea-cli` CLI; label changes on existing issues fall back to the Gitea REST API. External PRs are **not** a triage surface. See `docs/agents/issue-tracker.md`.

### Triage labels

Canonical five-role vocabulary (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`), created on the Gitea repo. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context layout — one `CONTEXT.md` + `docs/adr/` at the repo root (neither exists yet; created lazily by `/domain-modeling`). See `docs/agents/domain.md`.
