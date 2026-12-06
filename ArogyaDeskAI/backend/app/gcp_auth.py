"""Thread-safe GCP Access Token & Credentials Manager for Vertex AI Gemini 3.8 Live.

Supports:
  1. `GCP_SERVICE_ACCOUNT_JSON` env var containing either:
     - `type: "authorized_user"` (OAuth2 ADC JSON with client_id, client_secret, refresh_token)
     - `type: "service_account"` (IAM Service Account key JSON)
  2. Standard Application Default Credentials (`google.auth.default()`) on Cloud Run / GCE.

Auto-refreshes OAuth2 access tokens before expiry (60s safety window) with thread-safe locking.
"""

from __future__ import annotations

import json
import os
import threading
import time
from typing import Any, Dict, Optional, Tuple

import google.auth
from google.auth.transport.requests import Request as GoogleAuthRequest
from google.oauth2 import credentials as oauth2_credentials
from google.oauth2 import service_account


CLOUD_PLATFORM_SCOPES = ["https://www.googleapis.com/auth/cloud-platform"]


class GCPAccessTokenManager:
    """Thread-safe OAuth2 / ADC credential loader and access-token refresher."""

    def __init__(self, raw_json: Optional[str] = None, project_id: Optional[str] = None) -> None:
        self._lock = threading.RLock()
        self._raw_json = raw_json
        self._project_id = project_id
        self._creds: Any = None
        self._auth_type: str = "none"
        self._account_email: Optional[str] = None
        self._quota_project_id: Optional[str] = None
        self._cached_token: Optional[str] = None
        self._expires_at_epoch: float = 0.0

    def _effective_raw_json(self) -> str:
        val = self._raw_json if self._raw_json is not None else os.getenv("GCP_SERVICE_ACCOUNT_JSON", "")
        return val.strip()

    def _effective_project_id(self) -> str:
        if self._project_id:
            return self._project_id
        return os.getenv("GCP_PROJECT_ID", "").strip() or (self._quota_project_id or "")

    def is_configured(self) -> bool:
        return bool(self._effective_raw_json())

    def get_credentials(self) -> Tuple[Any, str]:
        """Build or return cached `google.auth.credentials.Credentials` + detected project ID."""
        with self._lock:
            if self._creds is not None:
                return self._creds, self._effective_project_id()

            raw = self._effective_raw_json()
            if raw:
                info = json.loads(raw)
                cred_type = info.get("type", "")
                self._auth_type = cred_type or "unknown"
                self._account_email = info.get("account") or info.get("client_email")
                self._quota_project_id = info.get("quota_project_id") or info.get("project_id")

                if cred_type == "authorized_user":
                    creds = oauth2_credentials.Credentials.from_authorized_user_info(
                        info,
                        scopes=CLOUD_PLATFORM_SCOPES,
                    )
                    proj = self._effective_project_id()
                    if proj and not creds.quota_project_id:
                        creds = creds.with_quota_project(proj)
                    self._creds = creds
                    return self._creds, proj

                if cred_type == "service_account":
                    creds = service_account.Credentials.from_service_account_info(
                        info,
                        scopes=CLOUD_PLATFORM_SCOPES,
                    )
                    self._creds = creds
                    return self._creds, self._effective_project_id()

                raise ValueError(
                    f"Unsupported GCP_SERVICE_ACCOUNT_JSON type '{cred_type}'. "
                    "Expected 'authorized_user' or 'service_account'."
                )

            # Fallback: Cloud Run / GCE Application Default Credentials
            creds, detected_project = google.auth.default(scopes=CLOUD_PLATFORM_SCOPES)
            self._creds = creds
            self._auth_type = "adc_default"
            if detected_project and not self._quota_project_id:
                self._quota_project_id = detected_project
            return self._creds, self._effective_project_id()

    def get_access_token(self, force_refresh: bool = False) -> Dict[str, Any]:
        """Retrieve a valid short-lived GCP OAuth2 Bearer access token, refreshing if needed."""
        with self._lock:
            now = time.time()
            if (
                not force_refresh
                and self._cached_token
                and now < (self._expires_at_epoch - 60.0)
            ):
                return {
                    "access_token": self._cached_token,
                    "expires_in_seconds": max(0, int(self._expires_at_epoch - now)),
                    "auth_type": self._auth_type,
                    "account": self._account_email,
                    "project_id": self._effective_project_id(),
                }

            creds, proj = self.get_credentials()
            if force_refresh or not creds.valid or not creds.token:
                creds.refresh(GoogleAuthRequest())

            self._cached_token = creds.token
            if getattr(creds, "expiry", None) is not None:
                # google-auth expiry is naive UTC datetime
                expiry_ts = creds.expiry.timestamp()
                # If naive UTC differed from local TZ, clamp reasonably to ~3600s when stale
                if expiry_ts <= now:
                    expiry_ts = now + 3500.0
                self._expires_at_epoch = expiry_ts
            else:
                self._expires_at_epoch = now + 3500.0

            return {
                "access_token": self._cached_token,
                "expires_in_seconds": max(0, int(self._expires_at_epoch - now)),
                "auth_type": self._auth_type,
                "account": self._account_email,
                "project_id": proj,
            }

    def get_auth_headers(self) -> Dict[str, str]:
        """Return Authorization Bearer + X-Goog-User-Project headers for Vertex AI Live."""
        tok_info = self.get_access_token()
        headers = {
            "Authorization": f"Bearer {tok_info['access_token']}",
        }
        if tok_info.get("project_id"):
            headers["X-Goog-User-Project"] = str(tok_info["project_id"])
        return headers

    def get_safe_status(self, verify_token: bool = False) -> Dict[str, Any]:
        """Return non-sensitive auth telemetry (never exposes raw secrets or full tokens)."""
        configured = self.is_configured()
        status: Dict[str, Any] = {
            "configured": configured,
            "auth_type": self._auth_type,
            "account": self._account_email,
            "project_id": self._effective_project_id(),
            "token_ready": False,
        }
        if not configured and not verify_token:
            return status

        if verify_token:
            try:
                tok = self.get_access_token()
                token_str = str(tok.get("access_token") or "")
                status.update(
                    {
                        "configured": True,
                        "auth_type": tok.get("auth_type"),
                        "account": tok.get("account"),
                        "project_id": tok.get("project_id"),
                        "token_ready": bool(token_str),
                        "token_prefix": f"{token_str[:10]}..." if len(token_str) > 10 else "",
                        "expires_in_seconds": tok.get("expires_in_seconds", 0),
                    }
                )
            except Exception as exc:
                status["error"] = str(exc)
        else:
            try:
                raw = self._effective_raw_json()
                info = json.loads(raw)
                status["auth_type"] = info.get("type", "unknown")
                status["account"] = info.get("account") or info.get("client_email")
                status["token_ready"] = bool(self._cached_token)
            except Exception as exc:
                status["error"] = f"Invalid GCP_SERVICE_ACCOUNT_JSON: {exc}"
        return status


gcp_token_manager = GCPAccessTokenManager()
