/**
 * ArogyaDesk AI — Node.js 20 SSRF-Hardened Vertex / Gemini 3.8 Live Proxy (:5001)
 *
 * Architecture (Slide 7 & Slide 9):
 *   - GCPTokenProvider: OAuth2/ADC IAM Auto-Refresh + X-Goog-User-Project
 *   - Upstream Host Allow-List (aiplatform.clients6.google.com, region aiplatform, generativelanguage)
 *   - JSON Schema Validator + URI Exfil Blocker (gs://, bigquery://)
 *   - Bidirectional WSS Multiplexer + Rate Limiter
 *   - Multi-Region Failover (asia-south1 <-> us-central1)
 */

import http from 'node:http';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

import {
  ALLOWED_UPSTREAM_HOSTS,
  SlidingWindowRateLimiter,
  validateBidiFrame,
  validateUpstreamUrl,
} from './security.js';
import { GCPTokenProvider } from './tokenProvider.js';

const PORT = Number(process.env.PROXY_PORT || 5001);
const PRIMARY_REGION = process.env.GCP_LOCATION || 'us-central1';
const FALLBACK_REGION = process.env.GCP_FALLBACK_LOCATION || 'asia-south1';
const SERVICE_ACCOUNT_JSON = (process.env.GCP_SERVICE_ACCOUNT_JSON || '').trim();
const USE_VERTEX =
  (process.env.GOOGLE_GENAI_USE_VERTEXAI || 'false').toLowerCase() === 'true' ||
  Boolean(SERVICE_ACCOUNT_JSON);
const GEMINI_API_KEY = (process.env.GEMINI_API_KEY || '').trim();
const RATE_LIMIT_MAX = Number(process.env.PROXY_RATE_LIMIT_MAX || 120);

const tokenProvider = new GCPTokenProvider({
  projectId: process.env.GCP_PROJECT_ID || '',
  apiKey: GEMINI_API_KEY,
  serviceAccountJson: SERVICE_ACCOUNT_JSON,
  useVertexAi: USE_VERTEX,
});

const rateLimiter = new SlidingWindowRateLimiter({
  maxRequests: RATE_LIMIT_MAX,
  windowMs: 60_000,
});

const app = express();
app.use(express.json({ limit: '256kb' }));

app.use((req, res, next) => {
  const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
  if (!rateLimiter.allow(clientIp)) {
    return res.status(429).json({ error: 'RATE_LIMIT_EXCEEDED' });
  }
  return next();
});

app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'ArogyaDesk AI SSRF-Hardened Vertex Proxy',
    port: PORT,
    vertex_mode: USE_VERTEX,
    auth: tokenProvider.getAuthSummary(),
    primary_region: PRIMARY_REGION,
    fallback_region: FALLBACK_REGION,
    allowed_upstream_hosts: Array.from(ALLOWED_UPSTREAM_HOSTS),
    uri_exfil_protection: ['gs://', 'bigquery://', 'file://', '169.254.169.254'],
  });
});

app.get('/proxy/auth-status', async (_req, res) => {
  try {
    const headers = await tokenProvider.getAuthHeaders();
    const bearer = headers.Authorization || '';
    const token = bearer.startsWith('Bearer ') ? bearer.slice(7) : '';
    return res.json({
      ok: true,
      ...tokenProvider.getAuthSummary(),
      tokenPrefix: token ? `${token.slice(0, 10)}...` : null,
      headerAttached: Boolean(headers.Authorization || headers['x-goog-api-key']),
    });
  } catch (err) {
    return res.status(502).json({
      ok: false,
      error: String(err.message || err),
    });
  }
});

app.post('/proxy/validate', (req, res) => {
  const result = validateBidiFrame(req.body);
  if (!result.ok) {
    return res.status(400).json({ valid: false, reason: result.reason });
  }
  return res.json({ valid: true });
});

function buildUpstreamCandidates() {
  if (USE_VERTEX) {
    return [PRIMARY_REGION, FALLBACK_REGION].map(
      (region) =>
        `wss://${region}-aiplatform.googleapis.com/ws/google.cloud.aiplatform.v1beta1.LlmBidiService/BidiGenerateContent`
    );
  }
  return [
    `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
  ];
}

async function connectUpstreamWithFailover() {
  const candidates = buildUpstreamCandidates();
  const authHeaders = await tokenProvider.getAuthHeaders();
  let lastError = null;

  for (const candidateUrl of candidates) {
    const check = validateUpstreamUrl(candidateUrl);
    if (!check.ok) {
      throw new Error(`Upstream rejected by SSRF allow-list: ${check.reason}`);
    }
    try {
      const ws = await new Promise((resolve, reject) => {
        const upstream = new WebSocket(candidateUrl, { headers: authHeaders });
        const timer = setTimeout(() => {
          upstream.terminate();
          reject(new Error(`Timeout connecting to ${check.url.hostname}`));
        }, 8000);
        upstream.once('open', () => {
          clearTimeout(timer);
          resolve(upstream);
        });
        upstream.once('error', (err) => {
          clearTimeout(timer);
          reject(err);
        });
      });
      return { upstream: ws, host: check.url.hostname };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('All upstream Vertex/Gemini regions failed');
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws-proxy' });

wss.on('connection', async (clientWs, req) => {
  const clientIp = req.socket.remoteAddress || 'unknown';
  if (!rateLimiter.allow(clientIp)) {
    clientWs.close(1008, 'RATE_LIMIT_EXCEEDED');
    return;
  }

  if (!USE_VERTEX && !GEMINI_API_KEY) {
    clientWs.send(
      JSON.stringify({
        proxyNotice: 'LOCAL_DEMO_MODE',
        message: 'Proxy active & hardened; set GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI=true for live upstream streaming.',
      })
    );
    clientWs.close(1000, 'DEMO_MODE');
    return;
  }

  let upstreamWs = null;
  try {
    const { upstream, host } = await connectUpstreamWithFailover();
    upstreamWs = upstream;
    clientWs.send(JSON.stringify({ proxyStatus: 'CONNECTED', upstreamHost: host }));
  } catch (err) {
    clientWs.send(JSON.stringify({ proxyError: String(err.message || err) }));
    clientWs.close(1011, 'UPSTREAM_UNAVAILABLE');
    return;
  }

  clientWs.on('message', (data) => {
    const text = typeof data === 'string' ? data : data.toString('utf8');
    const validation = validateBidiFrame(text);
    if (!validation.ok) {
      clientWs.send(JSON.stringify({ proxyBlocked: true, reason: validation.reason }));
      return;
    }
    if (upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
      upstreamWs.send(text);
    }
  });

  upstreamWs.on('message', (data) => {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.send(data.toString('utf8'));
    }
  });

  upstreamWs.on('close', () => {
    if (clientWs.readyState === WebSocket.OPEN) {
      clientWs.close(1000, 'UPSTREAM_CLOSED');
    }
  });

  clientWs.on('close', () => {
    if (upstreamWs && upstreamWs.readyState === WebSocket.OPEN) {
      upstreamWs.close(1000, 'CLIENT_CLOSED');
    }
  });
});

server.listen(PORT, () => {
  console.log(`[ArogyaDesk Proxy] SSRF-hardened Vertex/Gemini Live proxy listening on :${PORT}`);
});
