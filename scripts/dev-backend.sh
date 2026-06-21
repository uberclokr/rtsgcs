#!/usr/bin/env bash
# Run only the backend in the foreground, stdout tee'd to logs/backend.log.
# Good for a dedicated terminal pane. Ctrl-C stops it.
set -uo pipefail
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
mkdir -p "$root/logs"
cd "$root/app/backend"
./venv/bin/uvicorn main:app --host 0.0.0.0 --port "${BACKEND_PORT:-8000}" --reload --log-level info \
  2>&1 | tee "$root/logs/backend.log"
