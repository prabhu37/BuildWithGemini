"""Production Meta WhatsApp Business Cloud API Gateway for ArogyaDesk AI.

Production capabilities:
  - Official Meta Graph API (`WHATSAPP_API_VERSION`, default `v21.0`) with permanent
    System User Access Token (`WHATSAPP_ACCESS_TOKEN`) & Phone Number ID (`WHATSAPP_PHONE_NUMBER_ID`).
  - Automatic retries with exponential backoff on transient 429 / 5xx network errors.
  - Production Utility Template Mode (`WHATSAPP_USE_TEMPLATE_FIRST=true`): sends Meta-approved
    multilingual utility template (`WHATSAPP_TEMPLATE_NAME`) with 6 dynamic booking parameters
    for cold walk-in patients outside a 24h conversation window, or localized free-form text
    inside an active 24h session window.
  - Webhook challenge verification (`GET /api/whatsapp/webhook`) and HMAC-SHA256
    `X-Hub-Signature-256` verification (`POST /api/whatsapp/webhook`) for real-time
    delivery receipts (`sent`, `delivered`, `read`, `failed`).
"""

from __future__ import annotations

import hashlib
import hmac
import os
import re
import time
from typing import Any, Dict, List, Optional
from urllib.parse import quote

import httpx


META_LANGUAGE_MAP: Dict[str, str] = {
    "hi-IN": "hi",
    "ta-IN": "ta",
    "te-IN": "te",
    "kn-IN": "kn",
    "mr-IN": "mr",
    "en-IN": "en",
}


def normalize_indian_phone(raw_phone: str) -> str:
    """Return E.164 digits without '+' e.g. '919865194939'."""
    digits = re.sub(r"\D", "", raw_phone or "")
    if len(digits) == 10:
        return f"91{digits}"
    if len(digits) == 12 and digits.startswith("91"):
        return digits
    if len(digits) > 10:
        return f"91{digits[-10:]}"
    return f"91{digits}" if digits else ""


def get_whatsapp_provider_status() -> Dict[str, Any]:
    meta_token = os.getenv("WHATSAPP_ACCESS_TOKEN", "").strip()
    meta_phone_id = os.getenv("WHATSAPP_PHONE_NUMBER_ID", "").strip()
    api_version = os.getenv("WHATSAPP_API_VERSION", "v21.0").strip()
    use_template_first = os.getenv("WHATSAPP_USE_TEMPLATE_FIRST", "false").lower() == "true"
    template_name = os.getenv("WHATSAPP_TEMPLATE_NAME", "arogyadesk_opd_confirmation").strip()
    webhook_secret_set = bool(os.getenv("WHATSAPP_APP_SECRET", "").strip())
    webhook_verify_set = bool(os.getenv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "").strip())
    demo_phone = os.getenv("WHATSAPP_DEMO_RECIPIENT_PHONE", "").strip()

    if meta_token and meta_phone_id:
        return {
            "provider": "meta_cloud_api",
            "mode": "production_template" if use_template_first else "session_text_with_template_fallback",
            "api_version": api_version,
            "live_push_enabled": True,
            "auto_send_on_booking": True,
            "phone_number_id": meta_phone_id,
            "template_name": template_name,
            "webhook_verify_configured": webhook_verify_set,
            "webhook_hmac_configured": webhook_secret_set,
            "demo_recipient_configured": bool(demo_phone),
            "label": "Meta WhatsApp Business Cloud API (Production Ready)",
        }
    return {
        "provider": "whatsapp_web_link",
        "mode": "direct_link_fallback",
        "api_version": api_version,
        "live_push_enabled": False,
        "auto_send_on_booking": True,
        "webhook_verify_configured": webhook_verify_set,
        "webhook_hmac_configured": webhook_secret_set,
        "demo_recipient_configured": bool(demo_phone),
        "label": "Meta Cloud API not configured — set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID in .env",
    }


def build_utility_template_payload(
    to_e164: str,
    template_name: str,
    language: str,
    template_params: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Construct Meta WhatsApp Business Cloud API utility template payload."""
    if template_name == "hello_world":
        return {
            "messaging_product": "whatsapp",
            "to": to_e164,
            "type": "template",
            "template": {
                "name": "hello_world",
                "language": {"code": "en_US"},
            },
        }

    meta_lang = META_LANGUAGE_MAP.get(language, "en")
    template_obj: Dict[str, Any] = {
        "name": template_name,
        "language": {"code": meta_lang},
    }
    if template_params:
        template_obj["components"] = [
            {
                "type": "body",
                "parameters": [{"type": "text", "text": str(val)} for val in template_params],
            }
        ]
    return {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": to_e164,
        "type": "template",
        "template": template_obj,
    }


def _post_meta_with_retry(
    url: str,
    headers: Dict[str, str],
    payload: Dict[str, Any],
    max_attempts: int = 3,
) -> httpx.Response:
    last_exc: Optional[Exception] = None
    for attempt in range(max_attempts):
        try:
            resp = httpx.post(url, headers=headers, json=payload, timeout=10.0)
            if resp.status_code not in (429, 500, 502, 503, 504):
                return resp
            if attempt < max_attempts - 1:
                time.sleep(0.5 * (2**attempt))
            else:
                return resp
        except Exception as exc:
            last_exc = exc
            if attempt < max_attempts - 1:
                time.sleep(0.5 * (2**attempt))
    raise RuntimeError(f"Meta Graph API unreachable after {max_attempts} attempts: {last_exc}")


def verify_meta_webhook_signature(raw_body: bytes, signature_header: Optional[str]) -> bool:
    """Verify Meta X-Hub-Signature-256 HMAC-SHA256 webhook signature."""
    app_secret = os.getenv("WHATSAPP_APP_SECRET", "").strip()
    if not app_secret:
        # Signature verification disabled when WHATSAPP_APP_SECRET is unset (local dev)
        return True
    if not signature_header or not signature_header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    provided = signature_header.split("=", 1)[1].strip()
    return hmac.compare_digest(expected, provided)


def parse_meta_webhook_statuses(payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    """Extract delivery status receipts (`sent`, `delivered`, `read`, `failed`) from Meta webhook."""
    receipts: List[Dict[str, Any]] = []
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            value = change.get("value", {})
            for st in value.get("statuses", []):
                errors = st.get("errors") or []
                err_msg = None
                if errors:
                    first = errors[0]
                    err_msg = f"#{first.get('code')}: {first.get('title') or first.get('message')}"
                receipts.append(
                    {
                        "wamid": st.get("id"),
                        "recipient_id": st.get("recipient_id"),
                        "status": str(st.get("status", "")).upper(),
                        "timestamp": st.get("timestamp"),
                        "error": err_msg,
                    }
                )
    return receipts


def dispatch_whatsapp_message(
    raw_phone: str,
    message_text: str,
    channel: str = "WhatsApp",
    language: str = "en-IN",
    template_params: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Deliver a localized WhatsApp confirmation via official Meta Cloud API."""
    demo_phone = os.getenv("WHATSAPP_DEMO_RECIPIENT_PHONE", "").strip()
    effective_raw_phone = demo_phone or raw_phone
    e164_no_plus = normalize_indian_phone(effective_raw_phone)
    wa_me_url = f"https://wa.me/{e164_no_plus}?text={quote(message_text)}" if e164_no_plus else ""

    meta_token = os.getenv("WHATSAPP_ACCESS_TOKEN", "").strip()
    meta_phone_id = os.getenv("WHATSAPP_PHONE_NUMBER_ID", "").strip()
    api_version = os.getenv("WHATSAPP_API_VERSION", "v21.0").strip()
    use_template_first = os.getenv("WHATSAPP_USE_TEMPLATE_FIRST", "false").lower() == "true"
    template_name = os.getenv("WHATSAPP_TEMPLATE_NAME", "arogyadesk_opd_confirmation").strip()

    if not (meta_token and meta_phone_id and e164_no_plus):
        return {
            "provider": "whatsapp_web_link",
            "delivery_status": "READY_TO_SEND",
            "provider_message_id": None,
            "wa_me_url": wa_me_url,
            "error": None,
        }

    url = f"https://graph.facebook.com/{api_version}/{meta_phone_id}/messages"
    headers = {
        "Authorization": f"Bearer {meta_token}",
        "Content-Type": "application/json",
    }
    text_payload = {
        "messaging_product": "whatsapp",
        "recipient_type": "individual",
        "to": e164_no_plus,
        "type": "text",
        "text": {"preview_url": False, "body": message_text},
    }

    try:
        # Production Cold-Outreach Mode: send Meta-approved Utility Template first
        if use_template_first and template_name:
            tpl_payload = build_utility_template_payload(
                to_e164=e164_no_plus,
                template_name=template_name,
                language=language,
                template_params=template_params,
            )
            tpl_resp = _post_meta_with_retry(url, headers, tpl_payload)
            if tpl_resp.status_code < 300:
                body = tpl_resp.json()
                ext_id = (body.get("messages") or [{}])[0].get("id")
                return {
                    "provider": "meta_cloud_api",
                    "delivery_status": "DELIVERED",
                    "provider_message_id": ext_id,
                    "wa_me_url": wa_me_url,
                    "error": None,
                }
            # If custom template isn't approved yet (#132001), gracefully try free-form text
            if "132001" not in tpl_resp.text and "132000" not in tpl_resp.text:
                return _format_meta_error(tpl_resp, e164_no_plus, wa_me_url)

        # Standard 24-hour Session Text Message (full localized 6-language OPD token)
        resp = _post_meta_with_retry(url, headers, text_payload)
        if resp.status_code < 300:
            body = resp.json()
            ext_id = (body.get("messages") or [{}])[0].get("id")
            return {
                "provider": "meta_cloud_api",
                "delivery_status": "DELIVERED",
                "provider_message_id": ext_id,
                "wa_me_url": wa_me_url,
                "error": None,
            }

        # If 24-hour window is closed (#131047), fall back to approved utility template
        if "131047" in resp.text:
            fallback_tpl = build_utility_template_payload(
                to_e164=e164_no_plus,
                template_name=template_name or "hello_world",
                language=language,
                template_params=template_params,
            )
            tpl_resp = _post_meta_with_retry(url, headers, fallback_tpl)
            if tpl_resp.status_code < 300:
                body = tpl_resp.json()
                ext_id = (body.get("messages") or [{}])[0].get("id")
                return {
                    "provider": "meta_cloud_api",
                    "delivery_status": "DELIVERED",
                    "provider_message_id": ext_id,
                    "wa_me_url": wa_me_url,
                    "error": None,
                }

        return _format_meta_error(resp, e164_no_plus, wa_me_url)
    except Exception as exc:
        return {
            "provider": "meta_cloud_api",
            "delivery_status": "FAILED_FALLBACK_LINK",
            "provider_message_id": None,
            "wa_me_url": wa_me_url,
            "error": str(exc),
        }


def _format_meta_error(resp: httpx.Response, e164_no_plus: str, wa_me_url: str) -> Dict[str, Any]:
    if "131030" in resp.text:
        err_msg = (
            f"Meta #131030: +{e164_no_plus} is not in your Meta test allow-list. "
            "Switch to a verified production WhatsApp Business number or add it under API Setup."
        )
    elif "190" in resp.text:
        err_msg = (
            "Meta #190: Temporary Access Token expired. Replace WHATSAPP_ACCESS_TOKEN with a "
            "permanent System User Token from Meta Business Settings."
        )
    else:
        err_msg = f"Meta API {resp.status_code}: {resp.text[:220]}"

    return {
        "provider": "meta_cloud_api",
        "delivery_status": "FAILED_FALLBACK_LINK",
        "provider_message_id": None,
        "wa_me_url": wa_me_url,
        "error": err_msg,
    }
