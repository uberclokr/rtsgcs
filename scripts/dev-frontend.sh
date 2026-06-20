#!/usr/bin/env bash
# Run only the frontend (next dev) in the foreground, stdout tee'd to logs/frontend.log.
# Good for a dedicated terminal pane. Ctrl-C stops it.
set -uo pipefail
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
mkdir -p "$root/logs"
cd "$root/app/frontend"
npm run dev -- --port "${FRONTEND_PORT:-3002}" \
  2>&1 | tee "$root/logs/frontend.log"
