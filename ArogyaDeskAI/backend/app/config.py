"""Configuration, supported Indian languages, Gemini model fleet & unit economics."""

from __future__ import annotations

import os
from pathlib import Path
from typing import Dict, List


BASE_DIR = Path(__file__).resolve().parent.parent
ROOT_DIR = BASE_DIR.parent


def _load_dotenv_if_present() -> None:
    """Load root .env file into os.environ (without overwriting explicit env vars)."""
    env_file = ROOT_DIR / ".env"
    if not env_file.exists():
        return
    for raw_line in env_file.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        key = key.strip()
        value = value.strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in ("'", '"'):
            value = value[1:-1]
        if key and key not in os.environ:
            os.environ[key] = value


_load_dotenv_if_present()

DATA_DIR = BASE_DIR / "data"
DB_PATH = Path(os.getenv("AROGYADESK_DB_PATH", str(DATA_DIR / "arogyadesk_hmis.db")))
SAMPLE_ROSTER_PDF = DATA_DIR / "city_hospital_opd_roster.pdf"

HOSPITAL_NAME = os.getenv("HOSPITAL_NAME", "City Multi-Specialty Hospital")
DESK_NAME = os.getenv("DESK_NAME", "Main Desk")
OPD_WING = os.getenv("OPD_WING", "OPD Reception")

# --- Gemini API / Vertex AI Configuration ---
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY", "").strip()
GCP_SERVICE_ACCOUNT_JSON = os.getenv("GCP_SERVICE_ACCOUNT_JSON", "").strip()
GOOGLE_GENAI_USE_VERTEXAI = (
    os.getenv("GOOGLE_GENAI_USE_VERTEXAI", "false").lower() == "true"
    or bool(GCP_SERVICE_ACCOUNT_JSON)
)
GCP_PROJECT_ID = os.getenv("GCP_PROJECT_ID", "").strip()
GCP_LOCATION = os.getenv("GCP_LOCATION", "asia-south1")
GCP_FALLBACK_LOCATION = os.getenv("GCP_FALLBACK_LOCATION", "us-central1")

# Current Gemini 3.8 Live & Gemini Flash / 4 Hydrogen Fallback Fleet
GEMINI_LIVE_MODEL = os.getenv("GEMINI_LIVE_MODEL", "gemini-3.8-live")
GEMINI_FLASH_PRIMARY_MODEL = os.getenv("GEMINI_FLASH_PRIMARY_MODEL", "gemini-3.5-flash-lite")
GEMINI_FLASH_FALLBACK_MODELS: List[str] = [
    m.strip()
    for m in os.getenv(
        "GEMINI_FLASH_FALLBACK_MODELS",
        "gemini-4-hydrogen,gemini-3.1-flash-lite",
    ).split(",")
    if m.strip()
]

# Optional GCP persistence integrations
ENABLE_FIRESTORE = os.getenv("ENABLE_FIRESTORE", "false").lower() == "true"
ENABLE_BIGQUERY = os.getenv("ENABLE_BIGQUERY", "false").lower() == "true"
BIGQUERY_DATASET = os.getenv("BIGQUERY_DATASET", "arogyadesk_audit")
BIGQUERY_TABLE = os.getenv("BIGQUERY_TABLE", "nabh_reception_events")

# --- 6 Supported Regional Indian Languages ---
SUPPORTED_LANGUAGES: Dict[str, Dict[str, str]] = {
    "hi-IN": {
        "code": "hi-IN",
        "label": "Hindi",
        "native_label": "हिन्दी",
        "short": "Hindi",
        "code_mix": "HINDI / HINGLISH BARGE-IN",
        "voice_name": "Kore",
        "greeting": "Namaste! Main Joya hoon, ArogyaDesk AI Receptionist. Apna phone number ya UHID batayein aur kis doctor ka appointment chahiye?",
    },
    "ta-IN": {
        "code": "ta-IN",
        "label": "Tamil",
        "native_label": "தமிழ்",
        "short": "Tamil",
        "code_mix": "TAMIL / TANGLISH BARGE-IN",
        "voice_name": "Kore",
        "greeting": "Vanakkam! Naan Joya, ArogyaDesk AI Receptionist. Unga phone number alladhu UHID sollunga, endha doctor-kku appointment venum?",
    },
    "te-IN": {
        "code": "te-IN",
        "label": "Telugu",
        "native_label": "తెలుగు",
        "short": "Telugu",
        "code_mix": "TELUGU / TENGLISH BARGE-IN",
        "voice_name": "Kore",
        "greeting": "Namaskaram! Nenu Joya, ArogyaDesk AI Receptionist. Mee phone number leda UHID cheppandi, ee doctor appointment kavali?",
    },
    "kn-IN": {
        "code": "kn-IN",
        "label": "Kannada",
        "native_label": "ಕನ್ನಡ",
        "short": "Kannada",
        "code_mix": "KANNADA / KANGLISH BARGE-IN",
        "voice_name": "Kore",
        "greeting": "Namaskara! Naanu Joya, ArogyaDesk AI Receptionist. Nimma phone number athava UHID heli, yaava doctor appointment beku?",
    },
    "mr-IN": {
        "code": "mr-IN",
        "label": "Marathi",
        "native_label": "मराठी",
        "short": "Marathi",
        "code_mix": "MARATHI / MARATHI-EN BARGE-IN",
        "voice_name": "Kore",
        "greeting": "Namaskar! Mi Joya, ArogyaDesk AI Receptionist. Tumcha phone number kinva UHID sanga, kontya doctor chi appointment havi ahe?",
    },
    "en-IN": {
        "code": "en-IN",
        "label": "EN-IN",
        "native_label": "Indian English",
        "short": "Indian English",
        "code_mix": "INDIAN ENGLISH VOICE BARGE-IN",
        "voice_name": "Kore",
        "greeting": "Hello! I am Joya, your ArogyaDesk AI Receptionist. Please share your phone number, UHID, or ABHA ID and the doctor you would like to book.",
    },
}

# Unit Economics Constants (Slide 10)
UNIT_ECONOMICS = {
    "cost_per_booking_inr": 2.45,
    "cost_per_booking_usd": 0.029,
    "audio_first_cost_inr": 1.30,
    "monthly_saas_price_inr": 19999,
    "clinic_3k_cogs_inr": 7350,
    "hospital_30k_cogs_inr": 73500,
    "gross_margin_range": "63%-78%",
    "reception_cost_savings": ">85%",
    "breakdown": [
        {
            "component": "Vertex AI Gemini 3.8 Live Streaming",
            "basis": "3-min bidirectional audio/video stream",
            "per_booking_inr": 1.65,
            "per_booking_usd": 0.020,
        },
        {
            "component": "Gemini Flash Roster & Tool Routing",
            "basis": "MD5 cached roster + intent check (~8K tok)",
            "per_booking_inr": 0.15,
            "per_booking_usd": 0.002,
        },
        {
            "component": "Cloud Run + Firestore + BigQuery Audit",
            "basis": "Autoscaling containers + NABH audit log",
            "per_booking_inr": 0.25,
            "per_booking_usd": 0.003,
        },
        {
            "component": "WhatsApp / SMS Token Confirmation",
            "basis": "Localized regional token & room message",
            "per_booking_inr": 0.40,
            "per_booking_usd": 0.005,
        },
    ],
}
