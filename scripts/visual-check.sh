#!/usr/bin/env bash
# Self-contained visual verification: boot an ephemeral backend + mock_drone + frontend on test
# ports, screenshot the rendered globe, then tear everything down. Leaves a PNG for inspection.
#
#   ./scripts/visual-check.sh [outfile]
#
# Output: artifacts/screenshots/visual-check.png (or the path you pass). No preconditions; uses
# dedicated ports so it won't fight a running dev stack.
set -uo pipefail
root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$root"

OUT="${1:-artifacts/screenshots/visual-check.png}"
NUM_DRONES="${NUM_DRONES:-6}"
UDP_BASE_PORT="${UDP_BASE_PORT:-14751}"   # private range, away from dev/SITL (14551+)
BPORT="${BPORT:-18000}"
FPORT="${FPORT:-13002}"
mkdir -p "$(dirname "$OUT")" logs

pgids=()
cleanup() {
  for g in "${pgids[@]}"; do kill -TERM -"$g" 2>/dev/null; done
}
trap cleanup EXIT INT TERM

start() { # start "$cmd" in its own process group; record pgid
  setsid bash -c "$1" >"$2" 2>&1 &
  pgids+=("$!")
}

echo "[vc] backend  :$BPORT   mock x$NUM_DRONES (udp $UDP_BASE_PORT+)   frontend :$FPORT"
start "cd app/backend && NUM_DRONES=$NUM_DRONES UDP_BASE_PORT=$UDP_BASE_PORT ./venv/bin/uvicorn main:app --port $BPORT --log-level warning" logs/vc-backend.log
start "cd app/backend && NUM_DRONES=$NUM_DRONES UDP_BASE_PORT=$UDP_BASE_PORT ./venv/bin/python mock_drone.py" logs/vc-mock.log
start "cd app/frontend && NEXT_DIST_DIR=.next-vc NEXT_PUBLIC_BACKEND_WS=ws://localhost:$BPORT npm run dev -- --port $FPORT" logs/vc-frontend.log

echo "[vc] waiting for backend..."
curl -s --retry 40 --retry-delay 1 --retry-all-errors "http://localhost:$BPORT/" >/dev/null || { echo "[vc] backend never came up"; exit 1; }
echo "[vc] waiting for frontend..."
curl -s --retry 90 --retry-delay 1 --retry-all-errors "http://localhost:$FPORT/" >/dev/null || { echo "[vc] frontend never came up"; exit 1; }

echo "[vc] capturing screenshot..."
# Extra args after the outfile are forwarded to the screenshot driver (e.g. --select box).
( cd app/frontend && node scripts/screenshot.mjs "http://localhost:$FPORT" "$root/$OUT" --min-units 1 --settle 5000 "${@:2}" )
rc=$?
echo "[vc] done (rc=$rc) -> $OUT"
exit $rc
