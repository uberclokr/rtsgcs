#!/usr/bin/env bash
# Self-contained visual verification: boot an ephemeral backend + frontend on test ports, drive a
# build-and-drop spawn (Slice 7 retired the external mock_drone — the sim orchestrator now creates
# mock units in-process), screenshot the rendered globe, then tear everything down.
#
#   ./scripts/visual-check.sh [outfile] [extra screenshot args...]
#
# By default it spawns a unit via the debug menu (--select spawn) so the capture proves
# build-and-drop renders. Output: artifacts/screenshots/visual-check.png (or the path you pass).
# No preconditions; uses dedicated ports so it won't fight a running dev stack.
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

echo "[vc] backend  :$BPORT   sim pool x$NUM_DRONES (udp $UDP_BASE_PORT+)   frontend :$FPORT"
# No external mock_drone: the sim orchestrator spawns mock units in-process on demand (Slice 7).
start "cd app/backend && NUM_DRONES=$NUM_DRONES UDP_BASE_PORT=$UDP_BASE_PORT ./venv/bin/uvicorn main:app --port $BPORT --log-level warning" logs/vc-backend.log
start "cd app/frontend && NEXT_DIST_DIR=.next-vc NEXT_PUBLIC_BACKEND_WS=ws://localhost:$BPORT npm run dev -- --port $FPORT" logs/vc-frontend.log

echo "[vc] waiting for backend..."
curl -s --retry 40 --retry-delay 1 --retry-all-errors "http://localhost:$BPORT/" >/dev/null || { echo "[vc] backend never came up"; exit 1; }
echo "[vc] waiting for frontend..."
curl -s --retry 90 --retry-delay 1 --retry-all-errors "http://localhost:$FPORT/" >/dev/null || { echo "[vc] frontend never came up"; exit 1; }

echo "[vc] capturing screenshot..."
# Extra args after the outfile are forwarded to the screenshot driver. Default to driving a
# build-and-drop spawn (--select spawn) so the capture proves a unit renders; override by passing
# your own --select (e.g. --select rtl) as an extra arg.
extra=("${@:2}")
case " ${extra[*]} " in
  *" --select "*) ;;                       # caller chose a mode
  *) extra=(--select spawn "${extra[@]}");;
esac
( cd app/frontend && node scripts/screenshot.mjs "http://localhost:$FPORT" "$root/$OUT" --min-units 1 --settle 5000 "${extra[@]}" )
rc=$?
echo "[vc] done (rc=$rc) -> $OUT"
exit $rc
