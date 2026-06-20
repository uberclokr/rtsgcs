# RTSGCS backend

FastAPI + pymavlink bridge. See repo-root `CONTEXT.md` (glossary) and `docs/adr/` (decisions).

## Setup

```bash
python3 -m venv venv && source venv/bin/activate
pip install -r requirements-dev.txt        # runtime + test deps
uvicorn main:app --port 8000               # serves http://localhost:8000
pytest                                      # run the test suite
```

The order executor, telemetry bridge, and intent WebSocket protocol are built test-first in the
MVP slices (Gitea issues #2+).
