#!/usr/bin/env bash
set -euo pipefail

# Ensure bundled sample hospital roster PDF exists
python3 /app/backend/data/generate_sample_roster.py || true

# 1. Start FastAPI AI Receptionist Engine (:8000)
python3 -m uvicorn app.main:app --app-dir /app/backend --host 127.0.0.1 --port 8000 --log-level info &
BACKEND_PID=$!

# 2. Start Node.js 20 SSRF-Hardened Vertex Proxy (:5001)
node /app/proxy/server.js &
PROXY_PID=$!

# Wait until FastAPI (:8000) is genuinely ready BEFORE opening Nginx (:8080) to Cloud Run traffic
echo "Waiting for FastAPI backend on :8000..."
for i in $(seq 1 60); do
  if curl -fsS http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
    echo "FastAPI backend is healthy on :8000 (after ${i} checks)."
    break
  fi
  if ! kill -0 "$BACKEND_PID" 2>/dev/null; then
    echo "ERROR: FastAPI backend exited prematurely!" >&2
    exit 1
  fi
  sleep 0.5
done

# 3. Run Nginx Reverse Proxy & TLS/WSS/SSE Ingress (:8080) in foreground
nginx -g "daemon off;" &
NGINX_PID=$!

trap 'kill -TERM $BACKEND_PID $PROXY_PID $NGINX_PID 2>/dev/null || true' EXIT INT TERM
wait -n $BACKEND_PID $PROXY_PID $NGINX_PID
