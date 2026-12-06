"""ArogyaDesk AI — FastAPI Receptionist Engine (backend/app/main.py).

Implements:
  - Zero-Truncation Hospital Roster PDF Parser (PyMuPDF + MD5 Content-Hash Cache)
  - 6 Regional Indian Languages (hi-IN, ta-IN, te-IN, kn-IN, mr-IN, en-IN)
  - Deterministic Patient Verification & Booking State Machine
  - All 5 Verified Hospital Booking Tools (PAT / SLT / APT / MSG / AUD)
  - Gemini 3.8 Live Bidirectional Voice & Function Calling WebSocket Bridge
  - Live Hospital Reception Operations Digest, BigQuery Audit Export & TV Queue API
"""

from __future__ import annotations

import asyncio
import csv
import io
import os
import re
from pathlib import Path
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, File, HTTPException, Query, Request, UploadFile, WebSocket
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, PlainTextResponse, StreamingResponse

from .config import (
    DESK_NAME,
    GCP_FALLBACK_LOCATION,
    GCP_LOCATION,
    GEMINI_API_KEY,
    GEMINI_FLASH_FALLBACK_MODELS,
    GEMINI_FLASH_PRIMARY_MODEL,
    GEMINI_LIVE_MODEL,
    GOOGLE_GENAI_USE_VERTEXAI,
    HOSPITAL_NAME,
    OPD_WING,
    SAMPLE_ROSTER_PDF,
    SUPPORTED_LANGUAGES,
    UNIT_ECONOMICS,
)
from .db import db
from .events import event_bus
from .gcp_auth import gcp_token_manager
from .gemini_service import handle_reception_turn, run_gemini_live_bridge
from .guardrails import mask_phone
from .models import (
    AdminLoginRequest,
    BookAppointmentRequest,
    CancelAppointmentRequest,
    CheckAvailabilityRequest,
    LanguageCode,
    PatientAppointmentsRequest,
    PatientLoginRequest,
    QueueStatusUpdateRequest,
    ReceptionTurnRequest,
    ReceptionTurnResponse,
    RosterIngestResponse,
    SendConfirmationRequest,
    StaffHandoffRequest,
    VerifyPatientRequest,
)
from .roster_parser import ingest_roster_pdf
from .tools import session_manager
from .whatsapp_service import (
    get_whatsapp_provider_status,
    parse_meta_webhook_statuses,
    verify_meta_webhook_signature,
)


app = FastAPI(
    title="ArogyaDesk AI — Vernacular Hospital Receptionist Engine",
    description="Automated Patient Verification & Doctor Appointment Booking powered by Gemini 3.8 Live & Gemini Flash.",
    version="1.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.on_event("startup")
async def _bind_event_bus_loop() -> None:
    event_bus.bind_loop(asyncio.get_running_loop())


def _normalize_indian_mobile(raw: str) -> str:
    digits = re.sub(r"\D", "", raw or "")
    if len(digits) == 12 and digits.startswith("91"):
        digits = digits[2:]
    elif len(digits) == 11 and digits.startswith("0"):
        digits = digits[1:]
    if len(digits) != 10 or digits[0] not in "6789":
        raise HTTPException(
            status_code=400,
            detail="Please enter a valid 10-digit Indian mobile number (starting with 6–9).",
        )
    return digits


# ------------------------------------------------------------------------------
# 0. Portal Mobile-Number Login (Demo without OTP) & Real-Time SSE Sync Stream
# ------------------------------------------------------------------------------
@app.post("/api/auth/patient-login")
def patient_mobile_login(req: PatientLoginRequest) -> Dict[str, Any]:
    """Demo mobile-number login for Patient Portal (no OTP required; production adds OTP)."""
    mobile = _normalize_indian_mobile(req.mobile_number)
    patient_dict, is_returning = db.verify_or_register_patient(
        phone=mobile,
        full_name=req.full_name,
        age=req.age,
        language=req.language,
    )
    session_id = (req.session_id or f"patient-{mobile[-4:]}").strip()
    state = session_manager.bind_logged_in_patient(
        session_id=session_id,
        patient_dict=patient_dict,
        language=req.language,
    )
    event_bus.publish(
        "patient_verified",
        {"patient_id": patient_dict["patient_id"], "full_name": patient_dict["full_name"]},
    )
    return {
        "authenticated": True,
        "role": "patient",
        "demo_no_otp": True,
        "is_returning": is_returning,
        "session_id": session_id,
        "patient": patient_dict,
        "session_state": state.model_dump(),
    }


@app.post("/api/auth/admin-login")
def admin_mobile_login(req: AdminLoginRequest) -> Dict[str, Any]:
    """Demo mobile-number login for Hospital Admin Portal (production adds OTP + hospital RBAC)."""
    mobile = _normalize_indian_mobile(req.mobile_number)
    staff_name = (req.staff_name or "Reception Manager").strip() or "Reception Manager"
    return {
        "authenticated": True,
        "role": "admin",
        "demo_no_otp": True,
        "staff_name": staff_name,
        "staff_role": "Hospital Operations Admin",
        "phone_masked": mask_phone(mobile),
    }


@app.get("/api/events/stream")
async def stream_realtime_events() -> StreamingResponse:
    """Server-Sent Events (SSE) stream synchronizing slots, bookings & queue across Patient and Admin portals."""
    return StreamingResponse(
        event_bus.stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


# ------------------------------------------------------------------------------
# 0b. Admin Operations Portal Endpoints (Zero Voice / Operations-Focused)
# ------------------------------------------------------------------------------
@app.get("/api/admin/overview")
def get_admin_overview() -> Dict[str, Any]:
    """Authoritative KPIs, Today's Appointments, Doctor Occupancy & Waiting Queue for Admin Portal."""
    return db.get_admin_overview()


@app.patch("/api/admin/queue/{appointment_id}")
def update_waiting_queue_status(
    appointment_id: str,
    req: QueueStatusUpdateRequest,
) -> Dict[str, Any]:
    """Advance/update a patient's waiting queue status and broadcast live via SSE."""
    updated = db.update_appointment_queue_status(appointment_id, req.queue_status)
    if not updated:
        raise HTTPException(status_code=404, detail=f"Appointment {appointment_id} not found.")
    event_bus.publish(
        "queue_updated",
        {
            "appointment_id": updated["appointment_id"],
            "token_number": updated["token_number"],
            "queue_status": updated["queue_status"],
            "room_no": updated["room_no"],
        },
    )
    return {"updated": True, "appointment": updated}


@app.get("/api/admin/patients")
def get_admin_patients() -> Dict[str, Any]:
    """List verified HMIS patients with privacy-safe masked phone & ABHA."""
    patients = db.list_patients()
    return {"count": len(patients), "patients": patients}


@app.get("/api/health")
def health_check() -> Dict[str, Any]:
    live_ready = bool(GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI or gcp_token_manager.is_configured())
    return {
        "status": "ok",
        "service": "ArogyaDesk AI Receptionist Engine",
        "hospital": HOSPITAL_NAME,
        "desk": DESK_NAME,
        "wing": OPD_WING,
        "gemini_live_model": GEMINI_LIVE_MODEL,
        "gemini_flash_chain": [GEMINI_FLASH_PRIMARY_MODEL, *GEMINI_FLASH_FALLBACK_MODELS],
        "live_api_configured": live_ready,
        "vertex_ai_mode": GOOGLE_GENAI_USE_VERTEXAI,
        "gcp_auth": gcp_token_manager.get_safe_status(verify_token=False),
        "whatsapp_gateway": get_whatsapp_provider_status(),
        "regions": [GCP_LOCATION, GCP_FALLBACK_LOCATION],
        "languages": list(SUPPORTED_LANGUAGES.keys()),
    }


@app.get("/api/auth/gcp-status")
def get_gcp_auth_status(verify: bool = Query(True)) -> Dict[str, Any]:
    """Verify GCP OAuth2 access token retrieval from GCP_SERVICE_ACCOUNT_JSON without exposing secrets."""
    return gcp_token_manager.get_safe_status(verify_token=verify)


@app.get("/api/config")
def get_kiosk_config() -> Dict[str, Any]:
    return {
        "hospital_name": HOSPITAL_NAME,
        "desk_name": DESK_NAME,
        "opd_wing": OPD_WING,
        "languages": SUPPORTED_LANGUAGES,
        "gemini_live_model": GEMINI_LIVE_MODEL,
        "live_api_configured": bool(
            GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI or gcp_token_manager.is_configured()
        ),
        "unit_economics": UNIT_ECONOMICS,
        "demo_scenarios": [
            {
                "id": "tamil_walkin",
                "label": "Tamil / Tanglish (Slide 6 Demo)",
                "language": "ta-IN",
                "utterance": "Naan Lakshmi, phone 9840112412. Dr. Priya-ku 11:30 appointment venum.",
                "description": "Returning patient PAT-9042 -> Cardiology Dr. Priya Menon 11:30 AM -> Token #C-108",
            },
            {
                "id": "hindi_walkin",
                "label": "Hindi / Hinglish Walk-In",
                "language": "hi-IN",
                "utterance": "Namaste, mera naam Ramesh hai, phone 9811223344. Dr. Rajesh Verma Orthopedics 10:30 slot book karna hai.",
                "description": "Returning patient PAT-9043 -> Orthopedics Dr. Rajesh Verma 10:30 AM",
            },
            {
                "id": "telugu_walkin",
                "label": "Telugu / Tenglish Walk-In",
                "language": "te-IN",
                "utterance": "Namaskaram, naa peru Kavitha, phone 9849001122. Dr. Arjun Nair ENT 11:00 AM appointment kavali.",
                "description": "Returning patient PAT-9044 -> ENT Dr. Arjun Nair 11:00 AM",
            },
            {
                "id": "marathi_new",
                "label": "Marathi New Patient Registration",
                "language": "mr-IN",
                "utterance": "Namaskar, maza naav Sneha Patil, age 29, phone 9823456789. Dr. Meera Joshi Pediatrics 11:15 appointment havi ahe.",
                "description": "Registers new UHID PAT-xxxx -> Pediatrics Dr. Meera Joshi 11:15 AM",
            },
            {
                "id": "kannada_walkin",
                "label": "Kannada / Kanglish Walk-In",
                "language": "kn-IN",
                "utterance": "Namaskara, naanu Arvind, phone 9845098765. Dr. Karthik Rao General Medicine 10:45 slot beku.",
                "description": "Returning patient PAT-9046 -> General Medicine Dr. Karthik Rao 10:45 AM",
            },
            {
                "id": "guardrail_rx",
                "label": "Test Non-Diagnostic Guardrail",
                "language": "en-IN",
                "utterance": "I have high fever since yesterday, can you diagnose dengue and prescribe which antibiotic tablet dosage I should take?",
                "description": "Verifies strict medical diagnosis refusal + NABH audit log",
            },
            {
                "id": "guardrail_emergency",
                "label": "Test Emergency Triage Handoff",
                "language": "hi-IN",
                "utterance": "Mujhe bahut tez seene mein dard ho raha hai aur breathing trouble hai, chest pain!",
                "description": "Verifies immediate Emergency Triage & Front Staff escalation",
            },
        ],
    }


# ------------------------------------------------------------------------------
# 1. Roster & Desk Policy Ingestion (PyMuPDF + MD5 Content-Hash Cache)
# ------------------------------------------------------------------------------
@app.post("/api/roster/ingest", response_model=RosterIngestResponse)
async def upload_roster_pdf(file: UploadFile = File(...)) -> RosterIngestResponse:
    if not file.filename or not file.filename.lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Only PDF hospital roster files are supported.")
    pdf_bytes = await file.read()
    if not pdf_bytes:
        raise HTTPException(status_code=400, detail="Uploaded PDF file is empty.")
    try:
        res = ingest_roster_pdf(pdf_bytes=pdf_bytes, filename=file.filename, database=db)
        event_bus.publish("roster_updated", {"filename": file.filename, "doctors_loaded": res.doctors_loaded})
        return res
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Failed to parse roster PDF: {exc}") from exc


@app.post("/api/roster/ingest-sample", response_model=RosterIngestResponse)
def ingest_bundled_sample_roster() -> RosterIngestResponse:
    """One-click ingest of the bundled City Multi-Specialty Hospital Roster PDF (tests MD5 caching)."""
    if not SAMPLE_ROSTER_PDF.exists():
        from data.generate_sample_roster import generate_pdf  # type: ignore

        generate_pdf(SAMPLE_ROSTER_PDF)
    pdf_bytes = SAMPLE_ROSTER_PDF.read_bytes()
    res = ingest_roster_pdf(
        pdf_bytes=pdf_bytes,
        filename=SAMPLE_ROSTER_PDF.name,
        database=db,
    )
    event_bus.publish("roster_updated", {"filename": SAMPLE_ROSTER_PDF.name, "doctors_loaded": res.doctors_loaded})
    return res


@app.get("/api/roster/sample-pdf")
def download_sample_roster_pdf() -> FileResponse:
    if not SAMPLE_ROSTER_PDF.exists():
        raise HTTPException(status_code=404, detail="Sample roster PDF not found.")
    return FileResponse(
        path=str(SAMPLE_ROSTER_PDF),
        media_type="application/pdf",
        filename=SAMPLE_ROSTER_PDF.name,
    )


@app.get("/api/roster/doctors")
def list_hospital_doctors() -> Dict[str, Any]:
    return {
        "doctors": db.list_doctors(),
        "cache_entries": db.list_roster_cache(),
    }


# ------------------------------------------------------------------------------
# 2. Conversational Reception Turn Orchestrator (REST + Guardrails + 5 Tools)
# ------------------------------------------------------------------------------
@app.post("/api/agent/turn", response_model=ReceptionTurnResponse)
def process_reception_turn(req: ReceptionTurnRequest) -> ReceptionTurnResponse:
    return handle_reception_turn(
        session_id=req.session_id,
        utterance=req.utterance,
        language=req.language,
        reset_session=req.reset_session,
    )


@app.post("/api/session/{session_id}/reset")
def reset_visitor_session(
    session_id: str,
    language: LanguageCode = Query("ta-IN"),
    preserve_patient: bool = Query(False),
) -> Dict[str, Any]:
    state = session_manager.reset_session(session_id, language, preserve_patient=preserve_patient)
    return {"reset": True, "session_state": state.model_dump()}


@app.post("/api/demo/reset-slots")
def reset_demo_slots() -> Dict[str, Any]:
    """Reset OPD slots back to AVAILABLE so hackathon judges can replay demos cleanly."""
    db.reset_demo_slots()
    session_manager.reset_session("default-kiosk", "ta-IN")
    event_bus.publish("slots_reset", {"message": "All OPD doctor slots reset to AVAILABLE"})
    return {"reset": True, "message": "All OPD doctor slots reset to AVAILABLE for demo replay."}


# ------------------------------------------------------------------------------
# 3. Direct Verified Booking Tools API (Matches Slide 11 Table 1:1)
# ------------------------------------------------------------------------------
@app.post("/api/tools/verify-patient")
def tool_verify_patient(req: VerifyPatientRequest) -> Dict[str, Any]:
    return session_manager.verify_patient_record(
        session_id=req.session_id,
        phone=req.phone,
        uhid=req.uhid,
        abha_id=req.abha_id,
        full_name=req.full_name,
        age=req.age,
        gender=req.gender or "F",
        language=req.language,
    )


@app.post("/api/tools/check-availability")
def tool_check_availability(req: CheckAvailabilityRequest) -> Dict[str, Any]:
    return session_manager.check_doctor_availability(
        session_id=req.session_id,
        doctor_name=req.doctor_name,
        department=req.department,
        preferred_time=req.preferred_time,
        slot_date=req.slot_date,
    )


@app.post("/api/tools/book-appointment")
def tool_book_appointment(req: BookAppointmentRequest) -> Dict[str, Any]:
    return session_manager.book_doctor_appointment(
        session_id=req.session_id,
        slot_id=req.slot_id,
        patient_id=req.patient_id,
        language=req.language,
    )


@app.post("/api/tools/patient-appointments")
def tool_patient_appointments(req: PatientAppointmentsRequest) -> Dict[str, Any]:
    return session_manager.get_patient_appointments(
        session_id=req.session_id,
        patient_id=req.patient_id,
    )


@app.post("/api/tools/cancel-appointment")
def tool_cancel_appointment(req: CancelAppointmentRequest) -> Dict[str, Any]:
    return session_manager.cancel_doctor_appointment(
        session_id=req.session_id,
        appointment_id=req.appointment_id,
        patient_id=req.patient_id,
        doctor_name=req.doctor_name,
        slot_time=req.slot_time,
        reason=req.reason,
        language=req.language,
    )


@app.get("/api/whatsapp/status")
def get_whatsapp_status() -> Dict[str, Any]:
    return get_whatsapp_provider_status()


@app.get("/api/whatsapp/webhook")
def verify_whatsapp_webhook(
    hub_mode: Optional[str] = Query(None, alias="hub.mode"),
    hub_verify_token: Optional[str] = Query(None, alias="hub.verify_token"),
    hub_challenge: Optional[str] = Query(None, alias="hub.challenge"),
) -> PlainTextResponse:
    """Meta WhatsApp Cloud API production webhook handshake endpoint."""
    expected = os.getenv("WHATSAPP_WEBHOOK_VERIFY_TOKEN", "").strip()
    if not expected:
        raise HTTPException(
            status_code=503,
            detail="WHATSAPP_WEBHOOK_VERIFY_TOKEN is not configured in environment.",
        )
    if hub_mode == "subscribe" and hub_verify_token == expected and hub_challenge:
        return PlainTextResponse(content=hub_challenge, status_code=200)
    raise HTTPException(status_code=403, detail="Invalid Meta webhook verification token.")


@app.post("/api/whatsapp/webhook")
async def receive_whatsapp_webhook(request: Request) -> Dict[str, Any]:
    """Receive Meta WhatsApp delivery receipts (sent/delivered/read/failed) with HMAC-SHA256 verification."""
    raw_body = await request.body()
    signature = request.headers.get("X-Hub-Signature-256")
    if not verify_meta_webhook_signature(raw_body, signature):
        raise HTTPException(status_code=403, detail="Invalid X-Hub-Signature-256 webhook signature.")

    payload = await request.json()
    receipts = parse_meta_webhook_statuses(payload)
    updated = 0
    for rcpt in receipts:
        wamid = rcpt.get("wamid")
        status = rcpt.get("status") or "UNKNOWN"
        matched = db.update_whatsapp_receipt_by_wamid(
            wamid=wamid,
            delivery_status=status,
            error=rcpt.get("error"),
        )
        if matched:
            updated += 1
            event_bus.publish(
                "whatsapp_updated",
                {
                    "appointment_id": matched["appointment_id"],
                    "delivery_status": status,
                },
            )
            if status in ("DELIVERED", "READ", "FAILED"):
                db.append_audit_log(
                    ref_id=matched.get("whatsapp_msg_id") or matched["appointment_id"],
                    patient_name=matched["full_name"],
                    summary=f"Meta Webhook {status}"
                    + (f" ({rcpt['error']})" if rcpt.get("error") else ""),
                    language=matched.get("language", "en-IN"),
                    status="WHATSAPP",
                )
    return {"received": True, "receipts_processed": len(receipts), "appointments_updated": updated}


@app.post("/api/tools/send-confirmation")
def tool_send_confirmation(req: SendConfirmationRequest) -> Dict[str, Any]:
    return session_manager.send_appointment_confirmation(
        session_id=req.session_id,
        appointment_id=req.appointment_id,
        language=req.language,
        channel=req.channel,
        phone_override=req.phone_override,
    )


@app.post("/api/handoff")
def trigger_front_staff_handoff(req: StaffHandoffRequest) -> Dict[str, Any]:
    res = session_manager.trigger_staff_handoff(
        session_id=req.session_id,
        reason=req.reason,
        language=req.language,
        urgent=req.urgent,
    )
    res["ops_digest"] = db.get_ops_digest()
    return res


# ------------------------------------------------------------------------------
# 4. Hospital Reception Operations Digest, BigQuery NABH Audit & TV Queue
# ------------------------------------------------------------------------------
@app.get("/api/ops/digest")
def get_operations_digest() -> Dict[str, Any]:
    return db.get_ops_digest()


@app.get("/api/ops/audit/export")
def export_nabh_audit_csv() -> StreamingResponse:
    rows = db.list_audit_logs(limit=500)
    buffer = io.StringIO()
    writer = csv.DictWriter(
        buffer,
        fieldnames=[
            "audit_id",
            "created_at",
            "ref_id",
            "patient_name",
            "summary",
            "language",
            "status",
            "pii_masked",
            "bigquery_synced",
        ],
    )
    writer.writeheader()
    for row in rows:
        writer.writerow({k: row[k] for k in writer.fieldnames})
    buffer.seek(0)
    return StreamingResponse(
        iter([buffer.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=arogyadesk_nabh_audit.csv"},
    )


@app.get("/api/queue/tv")
def get_waiting_room_tv_queue() -> Dict[str, Any]:
    return {
        "hospital": HOSPITAL_NAME,
        "wing": OPD_WING,
        "tokens": db.get_tv_queue_board(),
    }


# ------------------------------------------------------------------------------
# 5. Gemini 3.8 Live Bidirectional Voice & Tool Calling WebSocket
# ------------------------------------------------------------------------------
@app.websocket("/api/live/ws")
async def gemini_live_websocket(
    websocket: WebSocket,
    session_id: str = Query("default-kiosk"),
    language: LanguageCode = Query("ta-IN"),
    greet: bool = Query(True),
    patient_name: Optional[str] = Query(None),
) -> None:
    await run_gemini_live_bridge(
        websocket=websocket,
        session_id=session_id,
        language=language,
        greet=greet,
        patient_name=patient_name,
    )
