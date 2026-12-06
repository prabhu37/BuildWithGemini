import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SlidingWindowRateLimiter,
  validateBidiFrame,
  validateUpstreamUrl,
} from '../security.js';
import { GCPTokenProvider } from '../tokenProvider.js';

test('Upstream allow-list permits Vertex AI & Gemini Live hosts and blocks SSRF', () => {
  assert.equal(
    validateUpstreamUrl('wss://aiplatform.clients6.google.com/ws/BidiGenerateContent').ok,
    true
  );
  assert.equal(
    validateUpstreamUrl('wss://asia-south1-aiplatform.googleapis.com/ws/BidiGenerateContent').ok,
    true
  );
  assert.equal(
    validateUpstreamUrl('wss://generativelanguage.googleapis.com/ws/BidiGenerateContent').ok,
    true
  );

  const ssrf = validateUpstreamUrl('http://169.254.169.254/computeMetadata/v1/');
  assert.equal(ssrf.ok, false);

  const evil = validateUpstreamUrl('wss://evil-attacker.example.com/steal');
  assert.equal(evil.ok, false);
  assert.match(evil.reason, /SSRF_BLOCKED_HOST/);
});

test('Bidi frame validator blocks gs:// and bigquery:// URI exfiltration & disallowed keys', () => {
  const valid = validateBidiFrame({
    realtimeInput: { text: 'Naan Lakshmi, Dr. Priya 11:30 slot venum' },
  });
  assert.equal(valid.ok, true);

  const gsExfil = validateBidiFrame({
    setup: { model: 'models/gemini-3.8-live', extra: 'gs://hospital-private-bucket/patients.csv' },
  });
  assert.equal(gsExfil.ok, false);
  assert.match(gsExfil.reason, /URI_EXFIL_BLOCKED/);

  const bqExfil = validateBidiFrame({
    clientContent: { uri: 'bigquery://prod-hospital/nabh_audit' },
  });
  assert.equal(bqExfil.ok, false);
  assert.match(bqExfil.reason, /URI_EXFIL_BLOCKED/);

  const badKey = validateBidiFrame({
    arbitraryShellExec: 'rm -rf /',
  });
  assert.equal(badKey.ok, false);
  assert.match(badKey.reason, /DISALLOWED_SCHEMA_KEY/);
});

test('SlidingWindowRateLimiter enforces per-IP limits', () => {
  const rl = new SlidingWindowRateLimiter({ maxRequests: 2, windowMs: 1000 });
  assert.equal(rl.allow('10.0.0.1', 100), true);
  assert.equal(rl.allow('10.0.0.1', 200), true);
  assert.equal(rl.allow('10.0.0.1', 300), false);
  assert.equal(rl.allow('10.0.0.1', 1200), true);
});

test('GCPTokenProvider exchanges authorized_user refresh_token and caches Bearer token', async () => {
  let fetchCalls = 0;
  const mockFetch = async (url, init) => {
    fetchCalls += 1;
    assert.equal(url, 'https://oauth2.googleapis.com/token');
    assert.equal(init.method, 'POST');
    assert.match(init.body, /grant_type=refresh_token/);
    assert.match(init.body, /client_id=test-client-id/);
    return {
      ok: true,
      json: async () => ({
        access_token: 'ya29.mock-gcp-access-token',
        expires_in: 3600,
      }),
    };
  };

  const provider = new GCPTokenProvider({
    projectId: 'project-test-123',
    serviceAccountJson: JSON.stringify({
      type: 'authorized_user',
      account: 'demo@example.com',
      client_id: 'test-client-id',
      client_secret: 'test-client-secret',
      refresh_token: '1//mock-refresh',
    }),
    fetchImpl: mockFetch,
  });

  const headers1 = await provider.getAuthHeaders();
  assert.equal(headers1.Authorization, 'Bearer ya29.mock-gcp-access-token');
  assert.equal(headers1['X-Goog-User-Project'], 'project-test-123');

  // Second call should hit in-memory cache (no second HTTP call)
  const headers2 = await provider.getAuthHeaders();
  assert.equal(headers2.Authorization, 'Bearer ya29.mock-gcp-access-token');
  assert.equal(fetchCalls, 1);
});
