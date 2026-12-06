/**
 * Security Guardrails for ArogyaDesk AI Vertex / Gemini Live Proxy:
 *  - Strict Upstream Host Allow-List (prevents SSRF)
 *  - Recursive URI Exfiltration Blocker (blocks gs://, bigquery://, file://, metadata IP)
 *  - JSON Schema Allow-List Validator for BidiGenerateContent frames
 *  - Sliding-Window Rate Limiter
 */

export const ALLOWED_UPSTREAM_HOSTS = new Set([
  'aiplatform.clients6.google.com',
  'asia-south1-aiplatform.googleapis.com',
  'us-central1-aiplatform.googleapis.com',
  'generativelanguage.googleapis.com',
]);

export const BLOCKED_URI_PATTERNS = [
  /gs:\/\//i,
  /bigquery:\/\//i,
  /file:\/\//i,
  /169\.254\.169\.254/i,
  /metadata\.google\.internal/i,
  /gopher:\/\//i,
];

const ALLOWED_BIDI_TOP_KEYS = new Set([
  'setup',
  'clientContent',
  'realtimeInput',
  'toolResponse',
  'client_content',
  'realtime_input',
  'tool_response',
]);

/**
 * Validate that a target upstream URL belongs strictly to Google's allow-listed Gemini/Vertex hosts.
 */
export function validateUpstreamUrl(urlString) {
  let parsed;
  try {
    parsed = new URL(urlString);
  } catch {
    return { ok: false, reason: 'INVALID_URL' };
  }
  if (parsed.protocol !== 'wss:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'DISALLOWED_PROTOCOL' };
  }
  if (!ALLOWED_UPSTREAM_HOSTS.has(parsed.hostname)) {
    return { ok: false, reason: `SSRF_BLOCKED_HOST:${parsed.hostname}` };
  }
  return { ok: true, url: parsed };
}

/**
 * Recursively scan any JSON payload for prohibited URI schemes (gs://, bigquery://, etc.).
 */
export function detectBlockedUri(value, path = '$') {
  if (typeof value === 'string') {
    for (const pattern of BLOCKED_URI_PATTERNS) {
      if (pattern.test(value)) {
        return { blocked: true, path, matched: pattern.source };
      }
    }
    return { blocked: false };
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const check = detectBlockedUri(value[i], `${path}[${i}]`);
      if (check.blocked) return check;
    }
    return { blocked: false };
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      const check = detectBlockedUri(v, `${path}.${k}`);
      if (check.blocked) return check;
    }
  }
  return { blocked: false };
}

/**
 * Validate incoming WebSocket JSON frame against BidiGenerateContent allow-list schema & URI exfil block.
 */
export function validateBidiFrame(rawMessage) {
  let payload;
  try {
    payload = typeof rawMessage === 'string' ? JSON.parse(rawMessage) : rawMessage;
  } catch {
    return { ok: false, reason: 'INVALID_JSON' };
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, reason: 'PAYLOAD_MUST_BE_OBJECT' };
  }

  const keys = Object.keys(payload);
  if (keys.length === 0) {
    return { ok: false, reason: 'EMPTY_PAYLOAD' };
  }
  for (const key of keys) {
    if (!ALLOWED_BIDI_TOP_KEYS.has(key)) {
      return { ok: false, reason: `DISALLOWED_SCHEMA_KEY:${key}` };
    }
  }

  const exfil = detectBlockedUri(payload);
  if (exfil.blocked) {
    return { ok: false, reason: `URI_EXFIL_BLOCKED:${exfil.path}` };
  }

  return { ok: true, payload };
}

/**
 * Sliding-window per-IP rate limiter.
 */
export class SlidingWindowRateLimiter {
  constructor({ maxRequests = 120, windowMs = 60_000 } = {}) {
    this.maxRequests = maxRequests;
    this.windowMs = windowMs;
    this.hits = new Map();
  }

  allow(clientKey, now = Date.now()) {
    const cutoff = now - this.windowMs;
    const timestamps = (this.hits.get(clientKey) || []).filter((ts) => ts > cutoff);
    if (timestamps.length >= this.maxRequests) {
      this.hits.set(clientKey, timestamps);
      return false;
    }
    timestamps.push(now);
    this.hits.set(clientKey, timestamps);
    return true;
  }
}
