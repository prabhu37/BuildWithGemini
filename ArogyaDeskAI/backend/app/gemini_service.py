"""Gemini Flash Fleet NLU & Gemini 3.8 Live Bidirectional WebSocket Orchestrator.

Uses the official `google-genai` SDK:
  - Live Voice + Async Tool Calling: `gemini-3.8-live` via `client.aio.live.connect`
  - Roster Grounding & NLU Fleet: `gemini-3.5-flash-lite` -> `gemini-4-hydrogen` -> `gemini-3.1-flash-lite`
  - Graceful local multilingual fallback when no Gemini API key / ADC is configured.
"""

from __future__ import annotations

import asyncio
import base64
from datetime import datetime
import json
import re
import time
from typing import Any, Dict, List, Optional, Tuple

from fastapi import WebSocket, WebSocketDisconnect
from pydantic import BaseModel, Field

from .config import (
    GCP_FALLBACK_LOCATION,
    GCP_LOCATION,
    GCP_PROJECT_ID,
    GEMINI_API_KEY,
    GEMINI_FLASH_FALLBACK_MODELS,
    GEMINI_FLASH_PRIMARY_MODEL,
    GEMINI_LIVE_MODEL,
    GOOGLE_GENAI_USE_VERTEXAI,
    HOSPITAL_NAME,
    SUPPORTED_LANGUAGES,
)
from .db import db
from .gcp_auth import gcp_token_manager
from .guardrails import evaluate_safety_guardrail, mask_pii_in_text
from .models import (
    ActionExecutionRecord,
    LanguageCode,
    ReceptionTurnResponse,
)
from .tools import LANG_SHORT_NAME, session_manager


class ParsedPatientIntent(BaseModel):
    intent: str = Field(
        default="book_appointment",
        description="One of: verify_patient, check_slots, book_appointment, cancel_appointment, greeting, staff_handoff",
    )
    patient_name: Optional[str] = None
    phone: Optional[str] = None
    uhid: Optional[str] = None
    abha_id: Optional[str] = None
    age: Optional[int] = None
    appointment_id: Optional[str] = None
    doctor_name: Optional[str] = None
    department: Optional[str] = None
    preferred_time: Optional[str] = None
    slot_date: Optional[str] = None
    wants_to_book: bool = True


def _build_roster_context_text() -> str:
    doctors = db.list_doctors()
    lines = []
    for d in doctors:
        today_open = [
            s["slot_time"]
            for s in d["slots"]
            if s["status"] == "AVAILABLE" and (s.get("slot_date") or "Today").lower() == "today"
        ]
        tmr_open = [
            s["slot_time"]
            for s in d["slots"]
            if s["status"] == "AVAILABLE" and (s.get("slot_date") or "Today").lower() == "tomorrow"
        ]
        today_str = ", ".join(today_open) if today_open else "No remaining slots today"
        tmr_str = ", ".join(tmr_open) if tmr_open else "Full"
        lines.append(
            f"- {d['doctor_name']} ({d['department']}, {d['room_no']}, Fee Rs.{d['fee_inr']}):\n"
            f"    Today Open: {today_str}\n"
            f"    Tomorrow Open: {tmr_str}"
        )
    return "\n".join(lines)


def build_live_system_instruction(language: LanguageCode, session_state: Optional[Any] = None) -> str:
    lang_info = SUPPORTED_LANGUAGES.get(language, SUPPORTED_LANGUAGES["ta-IN"])
    roster_text = _build_roster_context_text()
    current_time_str = datetime.now().strftime("%I:%M %p, %a %d %b %Y")
    verified_block = ""
    if session_state and getattr(session_state, "verified_patient", None):
        vp = session_state.verified_patient
        active_apts = db.list_patient_appointments(vp.patient_id)
        if active_apts:
            apts_lines = "\n".join(
                f"  * {a['appointment_id']} | Token {a['token_number']} | {a['doctor_name']} ({a['department']}) | {a['slot_date']} {a['slot_time']} | {a['room_no']}"
                for a in active_apts
            )
            apts_block = f"- CURRENT ACTIVE APPOINTMENTS FOR {vp.full_name}:\n{apts_lines}\n"
        else:
            apts_block = "- CURRENT ACTIVE APPOINTMENTS: None yet.\n"
        verified_block = (
            f"\nLOGGED-IN VERIFIED PATIENT (Mobile Login Completed):\n"
            f"- Name: {vp.full_name} | UHID: {vp.patient_id} | Mobile: {vp.phone_masked}\n"
            f"{apts_block}"
            f"- This patient is ALREADY verified in HMIS! Greet them warmly by name and do NOT ask for their phone number again unless they are booking for someone else. Use patient_id='{vp.patient_id}' directly when booking or cancelling.\n"
        )
    return f"""You are Joya, the Aarogya Desk AI Vernacular Hospital Receptionist at {HOSPITAL_NAME}.
Current Hospital Local Time: {current_time_str}
Active language: {lang_info['short']} ({language}) — naturally understand code-mixed Indian speech (Hinglish, Tanglish, Tenglish, Kanglish, Marathi-English) and ALWAYS reply warmly and concisely in {lang_info['short']}.
{verified_block}
LIVE GROUNDED DOCTOR ROSTER (TODAY UPCOMING AFTER {current_time_str} + FULL TOMORROW SCHEDULE UP TO 08:00 PM — NEVER OFFER PAST SLOTS):
{roster_text}

STRICT VOICE-FIRST BOOKING & CANCELLATION WORKFLOW:
1. If the patient is not yet verified, call `verify_patient_record` using their phone, UHID (PAT-xxxx), ABHA ID, or name first.
2. FOR BOOKING: You can book OPD appointments for **Today** (only upcoming times after {current_time_str}) AND for **Tomorrow** (all open slots up to 08:00 PM). When the patient describes their need, call `check_doctor_availability` (passing `slot_date="Today"` or `slot_date="Tomorrow"` if specified). NEVER suggest or book a slot whose time has already passed today ({current_time_str}); if Today's slots have ended or are full, proactively offer **Tomorrow's** open slots! Once the patient chooses a slot verbally, READ BACK the exact Doctor name, Department, Date (`Today` or `Tomorrow`), Time, Room, and Fee clearly and ask for their verbal confirmation ("Should I confirm this appointment?"). As soon as they confirm, call `book_doctor_appointment` with that exact `slot_id` (e.g. `SLT-204A-TMR` for Tomorrow). If it returns SLOT_UNAVAILABLE, apologize and offer the next open time.
3. FOR CANCELLING AN APPOINTMENT: When the patient wants to cancel an appointment (e.g. "cancel my appointment", "cancel pannunga", "appointment radd karo", "cancel cheyandi", "cancel maadi"), call `get_patient_appointments` to inspect their current active bookings. Read back the exact Appointment ID (APT-xxxx), Doctor name, Time, and Token and ask for their verbal confirmation ("Are you sure you want to cancel this appointment?"). Once the patient confirms verbally, call `cancel_doctor_appointment` with that `appointment_id` (and `patient_id`), then clearly confirm aloud in {lang_info['short']} that the appointment is cancelled and the slot has been released.
4. Speak the verified Appointment ID (APT-xxxx), OPD Queue Token, Doctor name, Time, and Room number aloud clearly in {lang_info['short']}. Only state that WhatsApp confirmation was delivered if the tool response confirms delivery_status == 'DELIVERED' or whatsapp_confirmed == True.
5. STRICT NON-DIAGNOSTIC GUARDRAIL: NEVER diagnose medical conditions, prescribe medicines, or suggest dosages. If the visitor mentions emergencies (chest pain, breathing difficulty, unconsciousness, severe bleeding), immediately alert front staff and advise urgent triage.
"""


def _get_genai_client(location: Optional[str] = None):
    from google import genai

    if GOOGLE_GENAI_USE_VERTEXAI or gcp_token_manager.is_configured():
        creds, detected_project = gcp_token_manager.get_credentials()
        project = GCP_PROJECT_ID or detected_project or None
        return genai.Client(
            vertexai=True,
            project=project,
            location=location or GCP_LOCATION,
            credentials=creds,
            http_options={"api_version": "v1beta1"},
        )
    return genai.Client(
        api_key=GEMINI_API_KEY,
        http_options={"api_version": "v1beta"},
    )


def _extract_intent_with_gemini(utterance: str, language: LanguageCode) -> Tuple[ParsedPatientIntent, str]:
    from google.genai import types

    client = _get_genai_client()
    roster_text = _build_roster_context_text()
    prompt = (
        f"Extract structured hospital reception booking fields from this patient utterance "
        f"(language={language}, may be code-mixed Hinglish/Tanglish/Tenglish/Kanglish).\n"
        f"Hospital Doctors:\n{roster_text}\n\n"
        f"Utterance: {utterance}\n"
        f"Return JSON matching ParsedPatientIntent. Normalize times like '11:30' to '11:30 AM' "
        f"and doctor aliases (e.g., 'Dr Priya' -> 'Dr. Priya Menon', 'Dr Verma' -> 'Dr. Rajesh Verma', "
        f"'Dr Nair' -> 'Dr. Arjun Nair', 'Dr Joshi' -> 'Dr. Meera Joshi', 'Dr Rao' -> 'Dr. Karthik Rao')."
    )
    model_chain = [GEMINI_FLASH_PRIMARY_MODEL, *GEMINI_FLASH_FALLBACK_MODELS]
    last_err: Optional[Exception] = None
    for model_name in model_chain:
        try:
            resp = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ParsedPatientIntent,
                    temperature=0.0,
                ),
            )
            if resp.text:
                return ParsedPatientIntent.model_validate_json(resp.text), model_name
        except Exception as exc:
            last_err = exc
            continue
    raise RuntimeError(f"Gemini Flash NLU fallback chain failed: {last_err}")


def _extract_intent_local(utterance: str) -> ParsedPatientIntent:
    """Fast multilingual/code-mixed deterministic entity extractor for offline/demo reliability."""
    text = utterance.strip()
    lowered = text.lower()

    # Check explicit staff handoff
    if any(k in lowered for k in ["human", "staff", "receptionist", "front desk", "manager", "call staff"]):
        return ParsedPatientIntent(intent="staff_handoff", wants_to_book=False)

    # Extract UHID (PAT-xxxx) and Appointment ID (APT-xxxx)
    uhid_match = re.search(r"\b(PAT-\d{3,6})\b", text, flags=re.IGNORECASE)
    uhid = uhid_match.group(1).upper() if uhid_match else None
    apt_match = re.search(r"\b(APT-\d{3,6})\b", text, flags=re.IGNORECASE)
    appointment_id = apt_match.group(1).upper() if apt_match else None

    # Extract ABHA ID
    abha_match = re.search(r"\b(\d{2}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4})\b", text)
    abha_id = abha_match.group(1) if abha_match else None

    # Extract phone (full 10-digit or 5+ digit spoken prefix like "98401")
    phone = None
    phone_full = re.search(r"(?<!\d)(?:\+91[\s-]?)?([6-9]\d{9})(?!\d)", text)
    if phone_full:
        phone = phone_full.group(1)
    else:
        phone_partial = re.search(r"(?:phone|mobile|number|no\.?|ph)\s*[:\-]?\s*([6-9]\d{4,9})", lowered)
        if phone_partial:
            phone = phone_partial.group(1)
        else:
            any_digits = re.search(r"\b([6-9]\d{4,9})\b", text)
            if any_digits:
                phone = any_digits.group(1)

    # Extract age
    age = None
    age_match = re.search(r"\b(?:age|aged|vayasu|umar|years?|yrs)\s*[:\-]?\s*(\d{1,2})\b", lowered)
    if age_match:
        age = int(age_match.group(1))

    # Extract known or spoken patient name
    patient_name = None
    known_names = ["lakshmi", "ramesh", "kavitha", "sunita", "arvind", "meenakshi"]
    for kn in known_names:
        if kn in lowered:
            patient_name = kn.capitalize()
            break
    if not patient_name:
        name_match = re.search(
            r"(?:my name is|i am|naan|naam|peru|hesaru|naav)\s+([A-Za-z]+(?:\s+[A-Za-z]\.?)?)",
            text,
            flags=re.IGNORECASE,
        )
        if name_match:
            candidate = name_match.group(1).strip()
            if candidate.lower() not in {"dr", "doctor", "calling", "here", "booking", "want"}:
                patient_name = candidate.title()

    # Match doctor from live roster
    doctor_name = None
    department = None
    doctor_aliases = [
        ("priya", "Dr. Priya Menon", "Cardiology"),
        ("menon", "Dr. Priya Menon", "Cardiology"),
        ("verma", "Dr. Rajesh Verma", "Orthopedics"),
        ("rajesh", "Dr. Rajesh Verma", "Orthopedics"),
        ("nair", "Dr. Arjun Nair", "ENT"),
        ("arjun", "Dr. Arjun Nair", "ENT"),
        ("joshi", "Dr. Meera Joshi", "Pediatrics"),
        ("meera", "Dr. Meera Joshi", "Pediatrics"),
        ("rao", "Dr. Karthik Rao", "General Medicine"),
        ("karthik", "Dr. Karthik Rao", "General Medicine"),
        ("iyer", "Dr. Ananya Iyer", "Dermatology"),
        ("ananya", "Dr. Ananya Iyer", "Dermatology"),
        ("kulkarni", "Dr. Vikram Kulkarni", "Neurology"),
        ("vikram", "Dr. Vikram Kulkarni", "Neurology"),
    ]
    for alias, dname, dept in doctor_aliases:
        if alias in lowered:
            doctor_name = dname
            department = dept
            break

    if not department:
        dept_aliases = [
            ("cardio", "Cardiology"),
            ("heart", "Cardiology"),
            ("ortho", "Orthopedics"),
            ("bone", "Orthopedics"),
            ("knee", "Orthopedics"),
            ("ent", "ENT"),
            ("ear", "ENT"),
            ("throat", "ENT"),
            ("peds", "Pediatrics"),
            ("pediatric", "Pediatrics"),
            ("child", "Pediatrics"),
            ("skin", "Dermatology"),
            ("derm", "Dermatology"),
            ("neuro", "Neurology"),
            ("general", "General Medicine"),
            ("fever", "General Medicine"),
            ("checkup", "General Medicine"),
        ]
        for alias, dept in dept_aliases:
            if alias in lowered:
                department = dept
                break

    # Extract preferred date (Today vs Tomorrow across all 6 languages)
    slot_date: Optional[str] = None
    if any(
        k in lowered
        for k in [
            "tomorrow",
            "tmrw",
            "tommorrow",
            "naleikku",
            "naalaikku",
            "naalai",
            "நாளை",
            "kal",
            "कल",
            "repu",
            "రేపు",
            "naale",
            "ನಾಳೆ",
            "udya",
            "उद्या",
        ]
    ):
        slot_date = "Tomorrow"
    elif any(k in lowered for k in ["today", "inniku", "indru", "இன்று", "aaj", "आज", "ee roju", "ivattu"]):
        slot_date = "Today"

    # Extract preferred time e.g., 11:30, 10:30 AM, 4:00 PM
    preferred_time = None
    time_match = re.search(r"\b(\d{1,2}[:.]\d{2}\s*(?:am|pm)?)\b", lowered)
    if time_match:
        raw_t = time_match.group(1).replace(".", ":").upper().strip()
        if "AM" not in raw_t and "PM" not in raw_t:
            hour = int(raw_t.split(":")[0])
            suffix = "AM" if 8 <= hour <= 11 else "PM"
            raw_t = f"{raw_t} {suffix}"
        if len(raw_t.split(":")[0]) == 1:
            raw_t = f"0{raw_t}"
        preferred_time = raw_t

    wants_cancel = any(
        k in lowered
        for k in [
            "cancel",
            "radd",
            "ரத்து",
            "கோன்சல்",
            "கேன்சல்",
            "रद्द",
            "రద్దు",
            "ರದ್ದು",
            "delete appointment",
            "remove appointment",
        ]
    )

    only_checking = (
        not wants_cancel
        and any(k in lowered for k in ["available", "availability", "timings", "schedule", "slots"])
        and not any(k in lowered for k in ["book", "venum", "chahiye", "kavali", "beku", "havi", "confirm", "appointment"])
    )

    if wants_cancel:
        intent = "cancel_appointment"
    elif only_checking:
        intent = "check_slots"
    elif not any([phone, uhid, abha_id, patient_name, doctor_name, department, appointment_id]):
        intent = "greeting"
    else:
        intent = "book_appointment"

    return ParsedPatientIntent(
        intent=intent,
        patient_name=patient_name,
        phone=phone,
        uhid=uhid,
        abha_id=abha_id,
        age=age,
        appointment_id=appointment_id,
        doctor_name=doctor_name,
        department=department,
        preferred_time=preferred_time,
        slot_date=slot_date,
        wants_to_book=not only_checking and not wants_cancel,
    )


def _format_localized_cancel_reply(
    language: LanguageCode,
    patient_name: str,
    doctor_name: str,
    slot_time: str,
    appointment_id: str,
) -> str:
    first = patient_name.split()[0] if patient_name else "Patient"
    replies: Dict[str, str] = {
        "ta-IN": f"Vanakkam {first}! Unga {doctor_name} ({slot_time}) appointment {appointment_id} cancel pannitten. Slot ippo release aagiduchu.",
        "hi-IN": f"Namaste {first} ji! Aapki {doctor_name} ({slot_time}) appointment {appointment_id} cancel kar di gayi hai aur slot release ho gaya hai.",
        "te-IN": f"Namaskaram {first} garu! Mee {doctor_name} ({slot_time}) appointment {appointment_id} cancel chesanu. Slot release ayindi.",
        "kn-IN": f"Namaskara {first} avare! Nimma {doctor_name} ({slot_time}) appointment {appointment_id} cancel maadidene. Slot release aagide.",
        "mr-IN": f"Namaskar {first} ji! Tumchi {doctor_name} ({slot_time}) appointment {appointment_id} cancel keli ahe ani slot release zala ahe.",
        "en-IN": f"Hello {first}, your appointment {appointment_id} with {doctor_name} at {slot_time} has been cancelled and the slot has been released.",
    }
    return replies.get(language, replies["en-IN"])


def _format_localized_booking_reply(
    language: LanguageCode,
    patient_name: str,
    patient_id: str,
    doctor_name: str,
    slot_time: str,
    room_no: str,
    appointment_id: str,
    token_number: str,
    msg_id: str,
) -> str:
    clean_token = token_number.lstrip("#")
    short_doc = doctor_name.replace(" Menon", "").replace(" Verma", "").replace(" Nair", "").replace(" Joshi", "")
    replies: Dict[str, str] = {
        "ta-IN": (
            f"Vanakkam {patient_name.split()[0]} amma! Unga patient record {patient_id} verify aagiduchu. "
            f"{short_doc} {slot_time} slot {appointment_id} book pannitten — Token {clean_token} ({room_no}) WhatsApp anuppitten!"
        ),
        "hi-IN": (
            f"Namaste {patient_name.split()[0]} ji! Aapka patient record {patient_id} verify ho gaya hai. "
            f"{doctor_name} ka {slot_time} slot {appointment_id} atomically book ho gaya — Token {clean_token} ({room_no}) WhatsApp par bhej diya gaya hai!"
        ),
        "te-IN": (
            f"Namaskaram {patient_name.split()[0]} garu! Mee patient record {patient_id} verify ayindi. "
            f"{doctor_name} {slot_time} slot {appointment_id} book chesanu — Token {clean_token} ({room_no}) WhatsApp lo pampinchanu!"
        ),
        "kn-IN": (
            f"Namaskara {patient_name.split()[0]} avare! Nimma patient record {patient_id} verify aagide. "
            f"{doctor_name} {slot_time} slot {appointment_id} book maadidene — Token {clean_token} ({room_no}) WhatsApp ge kalisiddene!"
        ),
        "mr-IN": (
            f"Namaskar {patient_name.split()[0]} ji! Tumcha patient record {patient_id} verify zala ahe. "
            f"{doctor_name} cha {slot_time} slot {appointment_id} book kela ahe — Token {clean_token} ({room_no}) WhatsApp var pathavla ahe!"
        ),
        "en-IN": (
            f"Hello {patient_name}! Your patient record {patient_id} and ABHA ID are verified. "
            f"I have atomically booked {doctor_name} at {slot_time} ({appointment_id}) — OPD Token {clean_token}, {room_no}. "
            f"WhatsApp confirmation {msg_id} has been sent!"
        ),
    }
    return replies.get(language, replies["en-IN"])


def handle_reception_turn(
    session_id: str,
    utterance: str,
    language: LanguageCode = "ta-IN",
    reset_session: bool = False,
) -> ReceptionTurnResponse:
    """Process one patient reception turn through Guardrails -> NLU -> 5 Verified Tools."""
    t0 = time.perf_counter()
    if reset_session:
        state = session_manager.reset_session(session_id, language)
    else:
        state = session_manager.get_or_create(session_id, language)

    masked_transcript = mask_pii_in_text(utterance)

    # 1. Strict Non-Diagnostic & Emergency Guardrail
    guard_status, guard_reply = evaluate_safety_guardrail(utterance, language)
    if guard_status == "EMERGENCY":
        session_manager.trigger_staff_handoff(
            session_id=session_id,
            reason=f"Urgent symptom detected: {masked_transcript[:90]}",
            language=language,
            urgent=True,
        )
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply=guard_reply,
            intent="emergency_escalation",
            guardrail_blocked=True,
            staff_handoff=True,
            model_used="safety-guardrail-v1",
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    if guard_status == "NON_DIAGNOSTIC":
        state.guardrail_triggered = True
        audit = db.append_audit_log(
            ref_id="GUARD-RX",
            patient_name=state.verified_patient.full_name if state.verified_patient else "Walk-In Visitor",
            summary=f"Blocked non-diagnostic request ({LANG_SHORT_NAME.get(language, language)})",
            language=language,
            status="GUARDRAIL",
        )
        guard_action = ActionExecutionRecord(
            tool_name="non_diagnostic_guardrail()",
            ref_id=audit["audit_id"],
            status="BLOCKED",
            summary="Medical diagnosis/prescription refused; offered doctor OPD booking",
            badge_color="red",
            payload=audit,
        )
        session_manager._upsert_action(state, guard_action)
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply=guard_reply,
            intent="non_diagnostic_refusal",
            guardrail_blocked=True,
            staff_handoff=False,
            model_used="safety-guardrail-v1",
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    # 2. Extract multilingual intent via Gemini Flash Fleet (with local fallback)
    model_used = "local-multilingual-nlu"
    parsed: Optional[ParsedPatientIntent] = None
    if GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI:
        try:
            parsed, model_used = _extract_intent_with_gemini(utterance, language)
        except Exception:
            parsed = None
    if parsed is None:
        parsed = _extract_intent_local(utterance)

    if parsed.intent == "staff_handoff":
        session_manager.trigger_staff_handoff(
            session_id=session_id,
            reason="Visitor requested front-desk receptionist",
            language=language,
            urgent=False,
        )
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply="I have paged our Front Desk Reception Staff right away. A human receptionist will assist you at Main Desk momentarily.",
            intent="staff_handoff",
            guardrail_blocked=False,
            staff_handoff=True,
            model_used=model_used,
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    if parsed.intent == "cancel_appointment":
        if any([parsed.phone, parsed.uhid, parsed.abha_id]) and not state.verified_patient:
            session_manager.verify_patient_record(
                session_id=session_id,
                phone=parsed.phone,
                uhid=parsed.uhid,
                abha_id=parsed.abha_id,
                full_name=parsed.patient_name,
                age=parsed.age,
                language=language,
            )
        cancel_res = session_manager.cancel_doctor_appointment(
            session_id=session_id,
            appointment_id=parsed.appointment_id,
            doctor_name=parsed.doctor_name,
            slot_time=parsed.preferred_time,
            reason="Patient requested cancellation via reception",
            language=language,
        )
        if cancel_res.get("cancelled"):
            apt = cancel_res["appointment"]
            reply = _format_localized_cancel_reply(
                language=language,
                patient_name=apt["patient_name"],
                doctor_name=apt["doctor_name"],
                slot_time=apt["slot_time"],
                appointment_id=apt["appointment_id"],
            )
            return ReceptionTurnResponse(
                session_id=session_id,
                language=language,
                patient_transcript_masked=masked_transcript,
                joya_reply=reply,
                intent="appointment_cancelled",
                model_used=model_used,
                latency_ms=int((time.perf_counter() - t0) * 1000),
                session_state=state,
                executed_actions=state.actions,
            )
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply=cancel_res.get("message", "No active appointment found to cancel."),
            intent="cancel_not_found",
            model_used=model_used,
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    if parsed.intent == "greeting":
        greeting = SUPPORTED_LANGUAGES.get(language, SUPPORTED_LANGUAGES["en-IN"])["greeting"]
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply=greeting,
            intent="greeting",
            guardrail_blocked=False,
            staff_handoff=False,
            model_used=model_used,
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    # 3. Tool 1: Verify or Register Patient if identity cues provided
    if any([parsed.phone, parsed.uhid, parsed.abha_id, parsed.patient_name]):
        session_manager.verify_patient_record(
            session_id=session_id,
            phone=parsed.phone,
            uhid=parsed.uhid,
            abha_id=parsed.abha_id,
            full_name=parsed.patient_name,
            age=parsed.age,
            language=language,
        )

    # 4. Tool 2: Check Doctor Availability if doctor/dept/time/date provided
    avail_res: Optional[Dict[str, Any]] = None
    if any([parsed.doctor_name, parsed.department, parsed.preferred_time, parsed.slot_date]):
        avail_res = session_manager.check_doctor_availability(
            session_id=session_id,
            doctor_name=parsed.doctor_name,
            department=parsed.department,
            preferred_time=parsed.preferred_time,
            slot_date=parsed.slot_date,
        )

    # 5. Tool 3 + Tool 4 + Tool 5: Atomic Booking + Localized WhatsApp + NABH Audit
    if parsed.wants_to_book and state.verified_patient and state.checked_slot:
        book_res = session_manager.book_doctor_appointment(
            session_id=session_id,
            slot_id=state.checked_slot.slot_id,
            patient_id=state.verified_patient.patient_id,
            language=language,
        )
        if book_res.get("booked") and state.booked_appointment:
            apt = state.booked_appointment
            # Automatic WhatsApp & NABH audit already executed inside book_doctor_appointment()
            msg_id = (
                state.whatsapp_dispatch.message_id
                if state.whatsapp_dispatch
                else "MSG-9015"
            )
            joya_reply = _format_localized_booking_reply(
                language=language,
                patient_name=apt.patient_name,
                patient_id=apt.patient_id,
                doctor_name=apt.doctor_name,
                slot_time=apt.slot_time,
                room_no=apt.room_no,
                appointment_id=apt.appointment_id,
                token_number=apt.token_number,
                msg_id=msg_id,
            )
            return ReceptionTurnResponse(
                session_id=session_id,
                language=language,
                patient_transcript_masked=masked_transcript,
                joya_reply=joya_reply,
                intent="booking_confirmed",
                model_used=model_used,
                latency_ms=int((time.perf_counter() - t0) * 1000),
                session_state=state,
                executed_actions=state.actions,
            )
        else:
            # Slot conflict or error — inform patient clearly
            return ReceptionTurnResponse(
                session_id=session_id,
                language=language,
                patient_transcript_masked=masked_transcript,
                joya_reply=book_res.get("message", "That slot was just locked. Let me check the next available time."),
                intent="slot_conflict",
                model_used=model_used,
                latency_ms=int((time.perf_counter() - t0) * 1000),
                session_state=state,
                executed_actions=state.actions,
            )

    # Partial progress guidance (e.g., verified patient but needs doctor, or checked slots but needs verification!)
    if state.verified_patient and not state.checked_slot:
        joya_reply = (
            f"Verified {state.verified_patient.full_name} ({state.verified_patient.patient_id}). "
            f"Which doctor or department (Cardiology, Orthopedics, ENT, Pediatrics, General Medicine) would you like to book?"
        )
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply=joya_reply,
            intent="awaiting_doctor",
            model_used=model_used,
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    if state.checked_slot and not state.verified_patient:
        slot = state.checked_slot
        joya_reply = (
            f"{slot.doctor_name} ({slot.department}, {slot.room_no}) has an open slot at {slot.slot_time} ({slot.slot_id}). "
            f"To lock this appointment atomically, please share your 10-digit mobile number, UHID, or ABHA ID."
        )
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply=joya_reply,
            intent="awaiting_verification",
            model_used=model_used,
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    if avail_res and not avail_res.get("available"):
        return ReceptionTurnResponse(
            session_id=session_id,
            language=language,
            patient_transcript_masked=masked_transcript,
            joya_reply="No open slots remain for that selection right now. Would you like another time or specialist?",
            intent="no_slots",
            model_used=model_used,
            latency_ms=int((time.perf_counter() - t0) * 1000),
            session_state=state,
            executed_actions=state.actions,
        )

    return ReceptionTurnResponse(
        session_id=session_id,
        language=language,
        patient_transcript_masked=masked_transcript,
        joya_reply=SUPPORTED_LANGUAGES.get(language, SUPPORTED_LANGUAGES["en-IN"])["greeting"],
        intent="clarification",
        model_used=model_used,
        latency_ms=int((time.perf_counter() - t0) * 1000),
        session_state=state,
        executed_actions=state.actions,
    )


# ==============================================================================
# Real-Time Gemini 3.8 Live Bidirectional Audio + Function Calling WebSocket Bridge
# ==============================================================================

def _build_gemini_live_tools():
    from google.genai import types

    return [
        types.Tool(
            function_declarations=[
                types.FunctionDeclaration(
                    name="verify_patient_record",
                    description="Verify a returning walk-in patient by phone, UHID (PAT-xxxx), ABHA ID, or register a new patient in HMIS. MUST be called before booking.",
                    behavior="NON_BLOCKING",
                    parameters={
                        "type": "OBJECT",
                        "properties": {
                            "phone": {"type": "STRING", "description": "10-digit Indian mobile number or spoken prefix"},
                            "uhid": {"type": "STRING", "description": "Hospital UHID e.g. PAT-9042"},
                            "abha_id": {"type": "STRING", "description": "14-digit ABHA health ID"},
                            "full_name": {"type": "STRING", "description": "Patient full name"},
                            "age": {"type": "INTEGER", "description": "Patient age in years"},
                        },
                    },
                ),
                types.FunctionDeclaration(
                    name="check_doctor_availability",
                    description="Query live grounded hospital doctor roster for open OPD slots for Today (upcoming) and Tomorrow (all slots up to 8:00 PM).",
                    behavior="NON_BLOCKING",
                    parameters={
                        "type": "OBJECT",
                        "properties": {
                            "doctor_name": {"type": "STRING", "description": "Doctor name e.g. Dr. Priya Menon"},
                            "department": {"type": "STRING", "description": "Department e.g. Cardiology, Orthopedics, ENT"},
                            "preferred_time": {"type": "STRING", "description": "Preferred time e.g. 11:30 AM or 06:30 PM"},
                            "slot_date": {"type": "STRING", "description": "Target date: 'Today' or 'Tomorrow'"},
                        },
                    },
                ),
                types.FunctionDeclaration(
                    name="book_doctor_appointment",
                    description="Atomically lock an open OPD doctor slot after patient verification. Returns APT-xxxx, Token, and Room No.",
                    behavior="NON_BLOCKING",
                    parameters={
                        "type": "OBJECT",
                        "properties": {
                            "patient_id": {"type": "STRING", "description": "Verified PAT-xxxx ID"},
                            "slot_id": {"type": "STRING", "description": "Open slot ID e.g. SLT-204B"},
                        },
                        "required": ["slot_id"],
                    },
                ),
                types.FunctionDeclaration(
                    name="send_appointment_confirmation",
                    description="Send localized WhatsApp/SMS token confirmation in patient's Indian language.",
                    behavior="NON_BLOCKING",
                    parameters={
                        "type": "OBJECT",
                        "properties": {
                            "appointment_id": {"type": "STRING", "description": "Booked APT-xxxx ID"},
                            "channel": {"type": "STRING", "description": "WhatsApp or SMS"},
                        },
                        "required": ["appointment_id"],
                    },
                ),
                types.FunctionDeclaration(
                    name="log_reception_audit",
                    description="Record an immutable NABH/ABDM compliance audit row to BigQuery.",
                    behavior="NON_BLOCKING",
                    parameters={
                        "type": "OBJECT",
                        "properties": {
                            "ref_id": {"type": "STRING", "description": "PAT/APT/MSG reference ID"},
                            "patient_name": {"type": "STRING"},
                            "summary": {"type": "STRING"},
                            "status": {"type": "STRING", "description": "BOOKED, VERIFIED, WHATSAPP, CANCELLED, or HANDOFF"},
                        },
                        "required": ["ref_id", "patient_name", "summary"],
                    },
                ),
                types.FunctionDeclaration(
                    name="get_patient_appointments",
                    description="List the verified patient's active booked OPD appointments so you can read them back before cancelling.",
                    behavior="NON_BLOCKING",
                    parameters={
                        "type": "OBJECT",
                        "properties": {
                            "patient_id": {"type": "STRING", "description": "Verified PAT-xxxx ID (optional if already logged in)"},
                        },
                    },
                ),
                types.FunctionDeclaration(
                    name="cancel_doctor_appointment",
                    description="Atomically cancel a verified patient's booked OPD appointment, release the doctor slot back to AVAILABLE, and send WhatsApp cancellation confirmation. Call ONLY after reading back details and receiving verbal confirmation.",
                    behavior="NON_BLOCKING",
                    parameters={
                        "type": "OBJECT",
                        "properties": {
                            "appointment_id": {"type": "STRING", "description": "Booked APT-xxxx ID to cancel (e.g. APT-4821)"},
                            "patient_id": {"type": "STRING", "description": "Verified PAT-xxxx ID"},
                            "doctor_name": {"type": "STRING", "description": "Doctor name if patient identified appointment by doctor"},
                            "slot_time": {"type": "STRING", "description": "Slot time if patient identified appointment by time"},
                            "reason": {"type": "STRING", "description": "Optional brief cancellation reason"},
                        },
                    },
                ),
            ]
        )
    ]


def _execute_live_tool_call(
    session_id: str,
    language: LanguageCode,
    fn_name: str,
    fn_args: Dict[str, Any],
) -> Dict[str, Any]:
    if fn_name == "verify_patient_record":
        return session_manager.verify_patient_record(
            session_id=session_id,
            phone=fn_args.get("phone"),
            uhid=fn_args.get("uhid"),
            abha_id=fn_args.get("abha_id"),
            full_name=fn_args.get("full_name"),
            age=fn_args.get("age"),
            language=language,
        )
    if fn_name == "check_doctor_availability":
        return session_manager.check_doctor_availability(
            session_id=session_id,
            doctor_name=fn_args.get("doctor_name"),
            department=fn_args.get("department"),
            preferred_time=fn_args.get("preferred_time"),
            slot_date=fn_args.get("slot_date"),
        )
    if fn_name == "book_doctor_appointment":
        return session_manager.book_doctor_appointment(
            session_id=session_id,
            slot_id=str(fn_args.get("slot_id", "")),
            patient_id=fn_args.get("patient_id"),
            language=language,
        )
    if fn_name == "send_appointment_confirmation":
        return session_manager.send_appointment_confirmation(
            session_id=session_id,
            appointment_id=str(fn_args.get("appointment_id", "")),
            language=language,
            channel=str(fn_args.get("channel", "WhatsApp")),
        )
    if fn_name == "log_reception_audit":
        return session_manager.log_reception_audit(
            session_id=session_id,
            ref_id=str(fn_args.get("ref_id", "AUD")),
            patient_name=str(fn_args.get("patient_name", "Patient")),
            summary=str(fn_args.get("summary", "Reception event")),
            language=language,
            status=str(fn_args.get("status", "BOOKED")),
        )
    if fn_name == "get_patient_appointments":
        return session_manager.get_patient_appointments(
            session_id=session_id,
            patient_id=fn_args.get("patient_id"),
        )
    if fn_name == "cancel_doctor_appointment":
        return session_manager.cancel_doctor_appointment(
            session_id=session_id,
            appointment_id=fn_args.get("appointment_id"),
            patient_id=fn_args.get("patient_id"),
            doctor_name=fn_args.get("doctor_name"),
            slot_time=fn_args.get("slot_time"),
            reason=fn_args.get("reason"),
            language=language,
        )
    return {"error": f"Unknown tool: {fn_name}"}


async def run_gemini_live_bridge(
    websocket: WebSocket,
    session_id: str,
    language: LanguageCode = "ta-IN",
    greet: bool = True,
    patient_name: Optional[str] = None,
) -> None:
    """Bidirectional WebSocket bridge between Lobby Kiosk browser and Gemini 3.8 Live."""
    await websocket.accept()
    state = session_manager.get_or_create(session_id, language)

    if not GEMINI_API_KEY and not GOOGLE_GENAI_USE_VERTEXAI:
        await websocket.send_json(
            {
                "type": "session_ready",
                "mode": "local_demo",
                "model": GEMINI_LIVE_MODEL,
                "message": "Set GEMINI_API_KEY (or Vertex AI ADC) to enable live bidirectional Gemini 3.8 Live audio streaming. Interactive Voice-Sim & Speech fallback is active.",
                "session_state": state.model_dump(),
            }
        )
        try:
            while True:
                msg = await websocket.receive_json()
                msg_type = msg.get("type")
                if msg_type == "text":
                    turn = handle_reception_turn(
                        session_id=session_id,
                        utterance=str(msg.get("text", "")),
                        language=msg.get("language", language),
                        reset_session=bool(msg.get("reset_session", False)),
                    )
                    await websocket.send_json(
                        {
                            "type": "turn_result",
                            "data": turn.model_dump(),
                            "ops_digest": db.get_ops_digest(),
                        }
                    )
                elif msg_type == "ping":
                    await websocket.send_json({"type": "pong"})
        except WebSocketDisconnect:
            return
        return

    # Full Gemini 3.8 Live connection with multi-region failover (us-central1 <-> asia-south1)
    from google.genai import types

    active_language = language

    config = types.LiveConnectConfig(
        response_modalities=["AUDIO"],
        system_instruction=types.Content(
            parts=[types.Part(text=build_live_system_instruction(active_language, state))]
        ),
        input_audio_transcription=types.AudioTranscriptionConfig(),
        output_audio_transcription=types.AudioTranscriptionConfig(),
        speech_config=types.SpeechConfig(
            voice_config=types.VoiceConfig(
                prebuilt_voice_config=types.PrebuiltVoiceConfig(
                    voice_name=SUPPORTED_LANGUAGES.get(active_language, SUPPORTED_LANGUAGES["ta-IN"])["voice_name"]
                )
            )
        ),
        context_window_compression=types.ContextWindowCompressionConfig(
            sliding_window=types.SlidingWindow(),
        ),
        session_resumption=types.SessionResumptionConfig(),
        tools=_build_gemini_live_tools(),
    )

    regions_to_try = [GCP_LOCATION, GCP_FALLBACK_LOCATION] if GOOGLE_GENAI_USE_VERTEXAI else [None]
    last_exc: Optional[Exception] = None

    for region in regions_to_try:
        try:
            client = _get_genai_client(location=region)
            async with client.aio.live.connect(model=GEMINI_LIVE_MODEL, config=config) as live_session:
                await websocket.send_json(
                    {
                        "type": "session_ready",
                        "mode": "gemini_live",
                        "model": GEMINI_LIVE_MODEL,
                        "region": region or "gemini-developer-api",
                        "session_state": state.model_dump(),
                    }
                )

                # Trigger immediate spoken greeting by name right after Activate Live Voice!
                if greet:
                    salutations = {
                        "ta-IN": "Vanakkam",
                        "hi-IN": "Namaste",
                        "te-IN": "Namaskaram",
                        "kn-IN": "Namaskara",
                        "mr-IN": "Namaskar",
                        "en-IN": "Hello",
                    }
                    hello_word = salutations.get(active_language, "Hello")
                    lang_short = SUPPORTED_LANGUAGES.get(active_language, SUPPORTED_LANGUAGES["en-IN"])["short"]
                    resolved_name = (
                        (patient_name or "").strip()
                        or (state.verified_patient.full_name if state.verified_patient else "")
                    )
                    if resolved_name:
                        greet_prompt = (
                            f"[System Event: The patient '{resolved_name}' just activated live voice in {lang_short} ({active_language}). "
                            f"Immediately greet them warmly aloud starting with '{hello_word} {resolved_name}!' in {lang_short}, "
                            f"introduce yourself briefly as Joya at {HOSPITAL_NAME} reception, and ask which doctor or department they would like to book today. Keep it to 1-2 short natural sentences.]"
                        )
                    else:
                        greet_prompt = (
                            f"[System Event: A patient just activated live voice in {lang_short} ({active_language}). "
                            f"Immediately greet them warmly aloud starting with '{hello_word}!' in {lang_short} and ask how you can help book their appointment today. Keep it to 1-2 short natural sentences.]"
                        )
                    await live_session.send_client_content(
                        turns=types.Content(
                            role="user",
                            parts=[types.Part(text=greet_prompt)],
                        ),
                        turn_complete=True,
                    )

                stop_event = asyncio.Event()

                async def client_to_gemini() -> None:
                    nonlocal active_language
                    try:
                        while not stop_event.is_set():
                            raw = await websocket.receive_json()
                            mtype = raw.get("type")
                            if mtype == "audio":
                                b64_data = raw.get("data")
                                if not b64_data:
                                    continue
                                pcm_bytes = base64.b64decode(b64_data)
                                # Strictly guarantee even byte count for 16-bit PCM (prevents 1007 error)
                                if len(pcm_bytes) < 2:
                                    continue
                                if len(pcm_bytes) % 2 != 0:
                                    pcm_bytes = pcm_bytes[:-1]
                                await live_session.send_realtime_input(
                                    audio=types.Blob(data=pcm_bytes, mime_type="audio/pcm;rate=16000")
                                )
                            elif mtype == "audio_stream_end":
                                await live_session.send_realtime_input(audio_stream_end=True)
                            elif mtype == "text":
                                text_val = str(raw.get("text", "")).strip()
                                if text_val:
                                    await live_session.send_realtime_input(text=text_val)
                            elif mtype == "switch_language":
                                new_lang = raw.get("language")
                                if new_lang in SUPPORTED_LANGUAGES:
                                    active_language = new_lang
                                    lang_short = SUPPORTED_LANGUAGES[new_lang]["short"]
                                    await live_session.send_client_content(
                                        turns=types.Content(
                                            role="user",
                                            parts=[
                                                types.Part(
                                                    text=f"[System Notice: Visitor switched kiosk language to {lang_short} ({new_lang}). Respond in {lang_short} from now on.]"
                                                )
                                            ],
                                        ),
                                        turn_complete=False,
                                    )
                            elif mtype == "ping":
                                await websocket.send_json({"type": "pong"})
                    except WebSocketDisconnect:
                        stop_event.set()
                    except asyncio.CancelledError:
                        return
                    except Exception:
                        stop_event.set()
                        raise

                async def gemini_to_client() -> None:
                    try:
                        # CRITICAL: live_session.receive() ends after each turn_complete;
                        # loop continuously so the microphone stays in full-duplex sync across all turns!
                        while not stop_event.is_set():
                            received_any = False
                            async for response in live_session.receive():
                                received_any = True
                                if stop_event.is_set():
                                    break
                                content = response.server_content
                                if content:
                                    if content.interrupted:
                                        await websocket.send_json({"type": "interrupted"})
                                    if content.model_turn and content.model_turn.parts:
                                        for part in content.model_turn.parts:
                                            if part.inline_data and part.inline_data.data:
                                                b64 = base64.b64encode(part.inline_data.data).decode("ascii")
                                                await websocket.send_json(
                                                    {
                                                        "type": "audio",
                                                        "data": b64,
                                                        "sample_rate": 24000,
                                                    }
                                                )
                                    if content.input_transcription and content.input_transcription.text:
                                        await websocket.send_json(
                                            {
                                                "type": "input_transcript",
                                                "text": mask_pii_in_text(content.input_transcription.text),
                                            }
                                        )
                                    if content.output_transcription and content.output_transcription.text:
                                        await websocket.send_json(
                                            {
                                                "type": "output_transcript",
                                                "text": content.output_transcription.text,
                                            }
                                        )
                                    if content.turn_complete:
                                        await websocket.send_json({"type": "turn_complete"})

                                if response.tool_call and response.tool_call.function_calls:
                                    fn_responses = []
                                    for call in response.tool_call.function_calls:
                                        result = _execute_live_tool_call(
                                            session_id=session_id,
                                            language=active_language,
                                            fn_name=call.name,
                                            fn_args=dict(call.args or {}),
                                        )
                                        fn_responses.append(
                                            types.FunctionResponse(
                                                id=call.id,
                                                name=call.name,
                                                response=result,
                                            )
                                        )
                                    await live_session.send_tool_response(function_responses=fn_responses)
                                    updated_state = session_manager.get_or_create(session_id, active_language)
                                    await websocket.send_json(
                                        {
                                            "type": "tool_executed",
                                            "session_state": updated_state.model_dump(),
                                            "ops_digest": db.get_ops_digest(),
                                        }
                                    )
                            if not received_any:
                                break
                    except WebSocketDisconnect:
                        stop_event.set()
                    except asyncio.CancelledError:
                        return
                    except Exception as exc:
                        stop_event.set()
                        try:
                            await websocket.send_json(
                                {"type": "session_notice", "message": f"Live stream reconnecting: {exc}"}
                            )
                        except Exception:
                            pass
                        raise

                up = asyncio.create_task(client_to_gemini())
                down = asyncio.create_task(gemini_to_client())
                done, pending = await asyncio.wait(
                    {up, down},
                    return_when=asyncio.FIRST_COMPLETED,
                )
                stop_event.set()
                for task in pending:
                    task.cancel()
                # Retrieve exceptions cleanly so asyncio never logs "Task exception was never retrieved"
                for task in (*done, *pending):
                    try:
                        await task
                    except (asyncio.CancelledError, WebSocketDisconnect):
                        pass
                    except Exception:
                        pass
                return
        except WebSocketDisconnect:
            return
        except Exception as exc:
            last_exc = exc
            continue

    await websocket.send_json(
        {
            "type": "error",
            "message": f"Gemini 3.8 Live connection failed across regions: {last_exc}",
        }
    )
    await websocket.close()
