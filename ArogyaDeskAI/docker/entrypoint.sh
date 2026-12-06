#!/usr/bin/env bash
set -euo pipefail

# Ensure bundled sample hospital roster PDF exists
python3 /app/backend/data/generate_sample_roster.py || true

# 1. Start FastAPI AI Receptionist Engine (:8000)
uvicorn app.main:app --app-dir /app/backend --host 127.0.0.1 --port 8000 &
BACKEND_PID=$!

# 2. Start Node.js 20 SSRF-Hardened Vertex Proxy (:5001)
node /app/proxy/server.js &
PROXY_PID=$!

# 3. Run Nginx Reverse Proxy & TLS/WSS Ingress (:8080) in foreground
nginx -g "daemon off;" &
NGINX_PID=$!

trap 'kill -TERM $BACKEND_PID $PROXY_PID $NGINX_PID 2>/dev/null || true' EXIT INT TERM
wait -n $BACKEND_PID $PROXY_PID $NGINX_PID
