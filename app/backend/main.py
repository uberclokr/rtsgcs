"""RTSGCS backend — FastAPI + pymavlink bridge.

Scaffolding only: a health endpoint and the app object. The telemetry bridge, the per-unit
order executor, and the intent-based WebSocket protocol are built in the MVP slices (Gitea #2+),
test-first. See CONTEXT.md and docs/adr/ for the design.
"""

from fastapi import FastAPI

app = FastAPI(title="RTSGCS")


@app.get("/")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "rtsgcs-backend"}
