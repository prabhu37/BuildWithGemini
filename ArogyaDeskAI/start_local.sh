#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

echo "Starting ArogyaDesk AI locally..."
echo "  - FastAPI Receptionist Engine : http://127.0.0.1:8000"
echo "  - Node.js 20 Vertex Proxy     : http://127.0.0.1:5001"
echo "  - React 18 Lobby Kiosk SPA    : http://127.0.0.1:5173"

# Load .env if present
if [[ -f "$ROOT_DIR/.env" ]]; then
  set -a
  source "$ROOT_DIR/.env"
  set +a
fi

python3 -m uvicorn app.main:app --app-dir "$ROOT_DIR/backend" --host 127.0.0.1 --port 8000 &
P1=$!

(cd "$ROOT_DIR/proxy" && node server.js) &
P2=$!

(cd "$ROOT_DIR/frontend" && npm run dev) &
P3=$!

trap 'kill $P1 $P2 $P3 2>/dev/null || true' EXIT INT TERM
wait
