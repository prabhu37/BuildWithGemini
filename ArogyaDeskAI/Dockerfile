# ==============================================================================
# ArogyaDesk AI — Single-Container Multi-Stage Build for Google Cloud Run (:8080)
# Bundles: React 18 SPA + FastAPI Python 3.11 (:8000) + Node.js 20 Proxy (:5001) + Nginx (:8080)
# ==============================================================================

# Stage 1: Build React 18 + Vite SPA
FROM node:20-slim AS frontend-build
WORKDIR /build/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# Stage 2: Install Node.js 20 SSRF-Hardened Vertex Proxy dependencies
FROM node:20-slim AS proxy-build
WORKDIR /build/proxy
COPY proxy/package*.json ./
RUN npm ci --omit=dev
COPY proxy/ ./

# Stage 3: Production Runtime (Python 3.11 + Node 20 + Nginx)
FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends \
    nginx curl ca-certificates gnupg tzdata \
    && ln -snf /usr/share/zoneinfo/Asia/Kolkata /etc/localtime && echo "Asia/Kolkata" > /etc/timezone \
    && mkdir -p /etc/apt/keyrings \
    && curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg \
    && echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_20.x nodistro main" > /etc/apt/sources.list.d/nodesource.list \
    && apt-get update && apt-get install -y --no-install-recommends nodejs \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Python backend
COPY backend/requirements.txt /app/backend/requirements.txt
RUN pip install --no-cache-dir -r /app/backend/requirements.txt
COPY backend/ /app/backend/

# Node proxy
COPY --from=proxy-build /build/proxy /app/proxy

# Frontend static bundle
COPY --from=frontend-build /build/frontend/dist /app/frontend/dist

# Nginx + Entrypoint
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY docker/entrypoint.sh /app/entrypoint.sh
RUN chmod +x /app/entrypoint.sh

ENV PORT=8080 \
    TZ=Asia/Kolkata \
    PYTHONUNBUFFERED=1 \
    BACKEND_PORT=8000 \
    PROXY_PORT=5001

EXPOSE 8080

ENTRYPOINT ["/app/entrypoint.sh"]
