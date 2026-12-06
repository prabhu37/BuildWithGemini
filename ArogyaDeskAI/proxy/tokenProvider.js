/**
 * Thread-safe / Single-flight GCPTokenProvider for Zero-Secret Enterprise Auth.
 *
 * Priority order for GCP OAuth2 Access Token retrieval:
 *   1. `GCP_SERVICE_ACCOUNT_JSON` (supports `type: "authorized_user"` refresh_token exchange
 *      via https://oauth2.googleapis.com/token, auto-refreshed 60s before expiry)
 *   2. Explicit short-lived `GCP_ACCESS_TOKEN` env var
 *   3. Google Cloud Run / GCE Metadata Server OAuth2 token
 *
 * Attaches `Authorization: Bearer <access_token>` and `X-Goog-User-Project` billing attribution.
 * Falls back to `x-goog-api-key` when running in Gemini Developer API mode.
 */

const GOOGLE_OAUTH2_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export class GCPTokenProvider {
  constructor({
    projectId = process.env.GCP_PROJECT_ID || '',
    apiKey = process.env.GEMINI_API_KEY || '',
    serviceAccountJson = process.env.GCP_SERVICE_ACCOUNT_JSON || '',
    useVertexAi,
    fetchImpl = fetch,
  } = {}) {
    this.projectId = projectId;
    this.apiKey = apiKey;
    this.serviceAccountJson = serviceAccountJson.trim();
    this.useVertexAi =
      typeof useVertexAi === 'boolean'
        ? useVertexAi
        : (process.env.GOOGLE_GENAI_USE_VERTEXAI || 'false').toLowerCase() === 'true' ||
          Boolean(this.serviceAccountJson);
    this.fetchImpl = fetchImpl;
    this._cachedToken = null;
    this._expiresAt = 0;
    this._inFlight = null;
    this._authMode = this.serviceAccountJson ? 'gcp_service_account_json' : this.useVertexAi ? 'metadata_adc' : 'api_key';
  }

  getAuthSummary() {
    let account = null;
    let credType = this._authMode;
    if (this.serviceAccountJson) {
      try {
        const parsed = JSON.parse(this.serviceAccountJson);
        account = parsed.account || parsed.client_email || null;
        credType = parsed.type || credType;
      } catch {
        credType = 'invalid_json';
      }
    }
    return {
      useVertexAi: this.useVertexAi,
      credType,
      account,
      projectId: this.projectId || null,
      hasCachedToken: Boolean(this._cachedToken && Date.now() < this._expiresAt - 60_000),
      expiresInSeconds: this._cachedToken ? Math.max(0, Math.floor((this._expiresAt - Date.now()) / 1000)) : 0,
    };
  }

  async getAuthHeaders() {
    if (!this.useVertexAi) {
      return this.apiKey ? { 'x-goog-api-key': this.apiKey } : {};
    }

    const token = await this.getAccessToken();
    const headers = {
      Authorization: `Bearer ${token}`,
    };
    if (this.projectId) {
      headers['X-Goog-User-Project'] = this.projectId;
    }
    return headers;
  }

  async getAccessToken(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this._cachedToken && now < this._expiresAt - 60_000) {
      return this._cachedToken;
    }
    if (this._inFlight) {
      return this._inFlight;
    }
    this._inFlight = this._refreshToken().finally(() => {
      this._inFlight = null;
    });
    return this._inFlight;
  }

  async _refreshToken() {
    // 1. GCP_SERVICE_ACCOUNT_JSON (authorized_user OAuth2 refresh_token exchange)
    if (this.serviceAccountJson) {
      const creds = JSON.parse(this.serviceAccountJson);
      if (creds.type === 'authorized_user') {
        if (!creds.client_id || !creds.client_secret || !creds.refresh_token) {
          throw new Error('GCP_SERVICE_ACCOUNT_JSON (authorized_user) is missing client_id, client_secret, or refresh_token');
        }
        const body = new URLSearchParams({
          client_id: creds.client_id,
          client_secret: creds.client_secret,
          refresh_token: creds.refresh_token,
          grant_type: 'refresh_token',
        });
        const resp = await this.fetchImpl(GOOGLE_OAUTH2_TOKEN_ENDPOINT, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
          signal: AbortSignal.timeout(8000),
        });
        if (!resp.ok) {
          const detail = await resp.text();
          throw new Error(`Google OAuth2 refresh_token exchange failed (${resp.status}): ${detail}`);
        }
        const data = await resp.json();
        if (!data.access_token) {
          throw new Error('Google OAuth2 response did not contain access_token');
        }
        if (!this.projectId && creds.quota_project_id) {
          this.projectId = creds.quota_project_id;
        }
        this._cachedToken = data.access_token;
        const ttlMs = Math.max(60, Number(data.expires_in || 3600)) * 1000;
        this._expiresAt = Date.now() + ttlMs;
        return this._cachedToken;
      }
      throw new Error(
        `Unsupported GCP_SERVICE_ACCOUNT_JSON type "${creds.type}" in Node proxy; use "authorized_user" or ADC metadata.`
      );
    }

    // 2. Explicit short-lived token via env
    if (process.env.GCP_ACCESS_TOKEN) {
      this._cachedToken = process.env.GCP_ACCESS_TOKEN;
      this._expiresAt = Date.now() + 45 * 60_000;
      return this._cachedToken;
    }

    // 3. Google Cloud Run / GCE Metadata Server OAuth2 token
    const metadataUrl =
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
    const resp = await this.fetchImpl(metadataUrl, {
      headers: { 'Metadata-Flavor': 'Google' },
      signal: AbortSignal.timeout(3000),
    });
    if (!resp.ok) {
      throw new Error(`Metadata token fetch failed (${resp.status})`);
    }
    const data = await resp.json();
    this._cachedToken = data.access_token;
    const ttlMs = Math.max(60, Number(data.expires_in || 3600)) * 1000;
    this._expiresAt = Date.now() + ttlMs;
    return this._cachedToken;
  }
}
