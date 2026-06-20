# Tech stack: Next.js + CesiumJS frontend, FastAPI + pymavlink backend

The rebuild keeps the stack the reference iteration proved out: a Next.js 16 (App Router) + React
19 + CesiumJS frontend, a FastAPI + pymavlink backend, and ArduPilot SITL in Podman for
simulation. We considered re-evaluating (e.g. MAVSDK instead of pymavlink, a non-Cesium globe) but
the reference demonstrated this combination handles the hard parts (3D terrain globe, multi-vehicle
MAVLink/UDP, browser real-time), so there was no live trade-off worth the cost of switching.
