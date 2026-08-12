#!/usr/bin/env bash
# Optional local orchestrator: starts the FastAPI engine (8000) in the background,
# then the Vite app (foreground). The web app also works without the Python engine.
set -u
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

BACKEND_LOG="/tmp/dev-server-logs/backend.log"
mkdir -p /tmp/dev-server-logs
pkill -f "uvicorn main:app" 2>/dev/null || true
(
  cd "$ROOT/backend"
  set -a; [ -f .env ] && . ./.env; set +a
  exec python3 -m uvicorn main:app --host 0.0.0.0 --port 8000 --reload >>"$BACKEND_LOG" 2>&1
) &
BACKEND_PID=$!
echo "[dev] FastAPI started (pid=$BACKEND_PID) → log: $BACKEND_LOG"

trap 'echo "[dev] stopping backend $BACKEND_PID"; kill $BACKEND_PID 2>/dev/null || true' EXIT INT TERM

cd "$ROOT"
if [ ! -x "node_modules/.bin/vite" ]; then
  echo "[dev] installing dependencies…"
  (command -v bun >/dev/null && bun install) || npm install --no-audit --no-fund
fi
exec npx vite dev "$@"
