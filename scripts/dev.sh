#!/usr/bin/env bash
# Launch backend + frontend together with live, prefixed stdout tee'd to logs/.
# You watch the combined stream here; Claude reads logs/backend.log + logs/frontend.log.
# Ctrl-C stops both. Override ports with BACKEND_PORT / FRONTEND_PORT.
set -uo pipefail
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$root"
mkdir -p logs

# Defaults avoid the stray ~/Desktop/RTSGCS stack (:8000) and NodeODM (:3000).
BACKEND_PORT="${BACKEND_PORT:-8001}"
FRONTEND_PORT="${FRONTEND_PORT:-3002}"

# Kill the whole process group (uvicorn, next, tee, ...) on exit.
trap 'trap - INT TERM EXIT; echo; echo "[dev] stopping..."; kill 0' INT TERM EXIT

echo "[dev] backend  http://localhost:${BACKEND_PORT}   -> logs/backend.log"
( cd app/backend && ./venv/bin/uvicorn main:app --host 0.0.0.0 --port "${BACKEND_PORT}" --reload --log-level info ) \
  2>&1 | sed -u 's/^/[backend]  /' | tee logs/backend.log &

echo "[dev] frontend http://localhost:${FRONTEND_PORT}   -> logs/frontend.log"
( cd app/frontend && npm run dev -- --port "${FRONTEND_PORT}" ) \
  2>&1 | sed -u 's/^/[frontend] /' | tee logs/frontend.log &

echo "[dev] both starting — Ctrl-C stops both. (Tail one elsewhere: tail -f logs/backend.log)"
wait
