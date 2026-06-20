---
name: visual-verify
description: Capture a screenshot of the running RTSGCS frontend (Cesium globe) and inspect it, to confirm a change actually renders. Use after frontend/rendering changes, as the visual step of slice verification, or whenever "does it look right?" matters — WebGL builds passing tells you nothing about what's on screen.
---

# Visual verification (browser screenshot)

The frontend is a Cesium WebGL globe; unit tests and `next build` don't prove anything renders.
This skill produces a PNG you then **Read** (the Read tool renders images) to confirm the globe,
units, labels, selection rings, paths, etc. actually appear.

Playwright + its chromium are already installed here. WebGL works headless via SwiftShader.
One-time on a fresh machine: `cd app/frontend && npx playwright install chromium`.

## Self-contained check (default — no preconditions)

Boots an ephemeral backend + `mock_drone` + frontend on dedicated test ports (18000 / udp 14751+ /
13002, isolated `NEXT_DIST_DIR=.next-vc` so it never fights a running `dev.sh`), frames the units,
screenshots, then tears everything down:

```bash
./scripts/visual-check.sh [outfile]      # default: artifacts/screenshots/visual-check.png
```

Then **Read** the output PNG. Expect: connected HUD with `units: N`, N cyan unit markers with
`UAV n / … m AGL` labels over the Oregon coast.

Tuning (env): `NUM_DRONES`, `BPORT`, `FPORT`, `UDP_BASE_PORT`.

## Against an already-running app

If a stack is already up (e.g. you ran `./scripts/dev.sh` + `mock_drone`), screenshot it directly:

```bash
cd app/frontend
node scripts/screenshot.mjs http://localhost:3002 ../../artifacts/screenshots/now.png --min-units 1 --settle 5000
```

`--min-units N` waits until the globe has ≥ N unit entities before capturing (avoids blank-globe
shots); `--settle MS` lets terrain/imagery tiles load.

## How it works (for extending it)

- `scripts/visual-check.sh` — orchestrates the ephemeral stack (per-server process groups; clean
  teardown) and calls the screenshot driver.
- `app/frontend/scripts/screenshot.mjs` — Playwright: waits for `window.__viewer` to have the
  expected entities, jumps the camera to their bounding sphere, screenshots, logs a `diag:` line
  (viewer present, entity count) and any page errors.
- `CesiumViewer` exposes `window.__viewer` and `window.Cesium` for camera control from the driver;
  unit markers set `disableDepthTestDistance` so terrain never hides them.

To verify a new feature (selection rings, waypoint paths, …), extend `screenshot.mjs` to drive the
relevant interaction (Playwright clicks/keys) before capturing, then Read the PNG.
