"""Pydantic v2 schemas for ArogyaDesk AI Receptionist Engine."""

from __future__ import annotations

from typing import Any, Dict, List, Literal, Optional
from pydantic import BaseModel, Field


LanguageCode = Literal["hi-IN", "ta-IN", "te-IN", "kn-IN", "mr-IN", "en-IN"]


class PatientRecord(BaseModel):
    patient_id: str = Field(..., description="Verified HMIS UHID e.g. PAT-9042")
    full_name: str
    age: int = Field(..., ge=0, le=120)
    gender: str = "F"
    phone_masked: str
    abha_id_masked: str
    abha_verified: bool = True
    is_returning: bool = True
    preferred_language: LanguageCode = "ta-IN"


class DoctorSlot(BaseModel):
    slot_id: str = Field(..., description="Unique OPD slot ID e.g. SLT-204B")
    doctor_id: str
    doctor_name: str
    department: str
    room_no: str
    fee_inr: int
    slot_time: str
    slot_date: str = "Today"
    status: Literal["AVAILABLE", "LOCKED", "PAST"] = "AVAILABLE"
    is_past: bool = False
    booked_by_patient_id: Optional[str] = None
    appointment_id: Optional[str] = None
    token_number: Optional[str] = None


class AppointmentConfirmation(BaseModel):
    appointment_id: str = Field(..., description="Verified appointment ID e.g. APT-4821")
    token_number: str = Field(..., description="OPD queue token e.g. #C-108")
    patient_id: str
    patient_name: str
    patient_age: int
    phone_masked: str
    abha_verified: bool
    is_returning: bool
    slot_id: str
    doctor_name: str
    department: str
    slot_time: str
    slot_date: str
    room_no: str
    fee_inr: int
    language: LanguageCode
    booked_at: str
    queue_status: str = "Waiting"


class WhatsAppDispatch(BaseModel):
    message_id: str = Field(..., description="Localized WhatsApp/SMS token ID e.g. MSG-9015")
    appointment_id: str
    patient_id: str
    channel: Literal["WhatsApp", "SMS"] = "WhatsApp"
    language: LanguageCode
    recipient_masked: str
    localized_message: str
    dispatched_at: str
    provider: str = "whatsapp_web_link"
    delivery_status: str = "READY_TO_SEND"
    provider_message_id: Optional[str] = None
    wa_me_url: Optional[str] = None
    error: Optional[str] = None


class AuditLogEntry(BaseModel):
    audit_id: str = Field(..., description="Immutable NABH/ABDM audit row e.g. AUD-7001")
    timestamp_display: str
    created_at: str
    ref_id: str
    patient_name: str
    summary: str
    language: str
    status: Literal["BOOKED", "VERIFIED", "WHATSAPP", "HANDOFF", "GUARDRAIL", "ROSTER", "CANCELLED"]
    pii_masked: bool = True
    bigquery_synced: bool = True


class CancelledAppointment(BaseModel):
    appointment_id: str
    token_number: str
    patient_id: str
    patient_name: str
    slot_id: str
    doctor_name: str
    department: str
    slot_time: str
    slot_date: str
    room_no: str
    language: LanguageCode
    cancelled_at: str
    reason: Optional[str] = None
    whatsapp_delivery_status: Optional[str] = None
    whatsapp_recipient_masked: Optional[str] = None
    whatsapp_error: Optional[str] = None


class ActionExecutionRecord(BaseModel):
    tool_name: str
    ref_id: str
    status: Literal["OK", "BLOCKED", "ESCALATED"] = "OK"
    summary: str
    badge_color: Literal["blue", "green", "teal", "amber", "purple", "red"] = "blue"
    payload: Dict[str, Any] = Field(default_factory=dict)


class SessionState(BaseModel):
    """Deterministic Patient Verification & Booking State Machine."""

    session_id: str
    language: LanguageCode = "ta-IN"
    stage: Literal[
        "GREETING",
        "PATIENT_VERIFIED",
        "SLOTS_CHECKED",
        "BOOKED",
        "CANCELLED",
        "STAFF_HANDOFF",
    ] = "GREETING"
    verified_patient: Optional[PatientRecord] = None
    checked_slot: Optional[DoctorSlot] = None
    booked_appointment: Optional[AppointmentConfirmation] = None
    cancelled_appointment: Optional[CancelledAppointment] = None
    whatsapp_dispatch: Optional[WhatsAppDispatch] = None
    actions: List[ActionExecutionRecord] = Field(default_factory=list)
    staff_handoff_reason: Optional[str] = None
    guardrail_triggered: bool = False


class RosterDoctorSummary(BaseModel):
    doctor_id: str
    doctor_name: str
    department: str
    room_no: str
    fee_inr: int
    slots: List[str]
    languages: List[str]


class RosterIngestResponse(BaseModel):
    md5_hash: str
    filename: str
    cache_hit: bool
    llm_token_cost_inr: float
    page_count: int
    character_count: int
    zero_truncation_verified: bool = True
    parser_model: str
    doctors_loaded: int
    slots_loaded: int
    rules_count: int
    doctors: List[RosterDoctorSummary]
    policy_rules: List[str]


class VerifyPatientRequest(BaseModel):
    session_id: str = "default-kiosk"
    phone: Optional[str] = None
    uhid: Optional[str] = None
    abha_id: Optional[str] = None
    full_name: Optional[str] = None
    age: Optional[int] = None
    gender: Optional[str] = "F"
    language: LanguageCode = "ta-IN"


class CheckAvailabilityRequest(BaseModel):
    session_id: str = "default-kiosk"
    doctor_name: Optional[str] = None
    department: Optional[str] = None
    preferred_time: Optional[str] = None
    slot_date: Optional[str] = None


class BookAppointmentRequest(BaseModel):
    session_id: str = "default-kiosk"
    patient_id: Optional[str] = None
    slot_id: str
    language: LanguageCode = "ta-IN"


class CancelAppointmentRequest(BaseModel):
    session_id: str = "default-kiosk"
    patient_id: Optional[str] = None
    appointment_id: Optional[str] = None
    doctor_name: Optional[str] = None
    slot_time: Optional[str] = None
    reason: Optional[str] = None
    language: LanguageCode = "ta-IN"


class PatientAppointmentsRequest(BaseModel):
    session_id: str = "default-kiosk"
    patient_id: Optional[str] = None


class SendConfirmationRequest(BaseModel):
    session_id: str = "default-kiosk"
    appointment_id: str
    language: LanguageCode = "ta-IN"
    channel: Literal["WhatsApp", "SMS"] = "WhatsApp"
    phone_override: Optional[str] = None


class StaffHandoffRequest(BaseModel):
    session_id: str = "default-kiosk"
    reason: str = "Walk-in patient requested front-desk assistance"
    language: LanguageCode = "ta-IN"
    urgent: bool = False


class ReceptionTurnRequest(BaseModel):
    session_id: str = "default-kiosk"
    utterance: str = Field(..., min_length=1, max_length=1000)
    language: LanguageCode = "ta-IN"
    reset_session: bool = False


class ReceptionTurnResponse(BaseModel):
    session_id: str
    language: LanguageCode
    patient_transcript_masked: str
    joya_reply: str
    intent: str
    guardrail_blocked: bool = False
    staff_handoff: bool = False
    model_used: str
    latency_ms: int
    session_state: SessionState
    executed_actions: List[ActionExecutionRecord]


QueueStatus = Literal["Waiting", "Called", "In consultation", "Completed"]


class PatientLoginRequest(BaseModel):
    mobile_number: str = Field(..., min_length=10, max_length=20)
    full_name: Optional[str] = None
    age: Optional[int] = Field(default=None, ge=0, le=120)
    language: LanguageCode = "en-IN"
    session_id: Optional[str] = None


class AdminLoginRequest(BaseModel):
    mobile_number: str = Field(..., min_length=10, max_length=20)
    staff_name: Optional[str] = "Reception Manager"


class QueueStatusUpdateRequest(BaseModel):
    queue_status: QueueStatus
