"""Verified Gemini Live Tool Executor & Deterministic Reception State Machine.

Implements all 5 verified hospital tools specified in Slides 2, 4, 5, 7, and 11:
  1. verify_patient_record()          -> PAT-xxxx + ABHA Match
  2. check_doctor_availability()      -> SLT-xxxx + Open Times
  3. book_doctor_appointment()        -> APT-xxxx + Token #C-108 + Room No (Atomic Lock!)
  4. send_appointment_confirmation()  -> MSG-xxxx + Localized WhatsApp/SMS Token
  5. log_reception_audit()            -> AUD-xxxx Immutable NABH/ABDM Row
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from .db import HospitalDatabase, db as default_db
from .events import event_bus
from .guardrails import mask_phone
from .models import (
    ActionExecutionRecord,
    AppointmentConfirmation,
    CancelledAppointment,
    DoctorSlot,
    LanguageCode,
    PatientRecord,
    SessionState,
    WhatsAppDispatch,
)
from .whatsapp_service import dispatch_whatsapp_message


# Localized WhatsApp / SMS token templates in all 6 Regional Indian Languages
WHATSAPP_TEMPLATES: Dict[str, str] = {
    "hi-IN": (
        "ArogyaDesk AI | City Multi-Specialty Hospital\n"
        "Namaste {patient_name}! Aapki appointment confirm ho gayi hai.\n"
        "Appointment ID: {appointment_id} | OPD Token: {token_number}\n"
        "Doctor: {doctor_name} ({department})\n"
        "Samay: {slot_date} {slot_time} | {room_no}\n"
        "OPD Fee: Rs. {fee_inr} | UHID: {patient_id}"
    ),
    "ta-IN": (
        "ArogyaDesk AI | City Multi-Specialty Hospital\n"
        "Vanakkam {patient_name}! Unga doctor appointment confirm aagiduchu.\n"
        "Appointment ID: {appointment_id} | OPD Token: {token_number}\n"
        "Doctor: {doctor_name} ({department})\n"
        "Neram: {slot_date} {slot_time} | {room_no}\n"
        "OPD Fee: Rs. {fee_inr} | UHID: {patient_id}"
    ),
    "te-IN": (
        "ArogyaDesk AI | City Multi-Specialty Hospital\n"
        "Namaskaram {patient_name}! Mee doctor appointment confirm ayindi.\n"
        "Appointment ID: {appointment_id} | OPD Token: {token_number}\n"
        "Doctor: {doctor_name} ({department})\n"
        "Samayam: {slot_date} {slot_time} | {room_no}\n"
        "OPD Fee: Rs. {fee_inr} | UHID: {patient_id}"
    ),
    "kn-IN": (
        "ArogyaDesk AI | City Multi-Specialty Hospital\n"
        "Namaskara {patient_name}! Nimma doctor appointment confirm aagide.\n"
        "Appointment ID: {appointment_id} | OPD Token: {token_number}\n"
        "Doctor: {doctor_name} ({department})\n"
        "Samaya: {slot_date} {slot_time} | {room_no}\n"
        "OPD Fee: Rs. {fee_inr} | UHID: {patient_id}"
    ),
    "mr-IN": (
        "ArogyaDesk AI | City Multi-Specialty Hospital\n"
        "Namaskar {patient_name}! Tumchi doctor appointment confirm zali ahe.\n"
        "Appointment ID: {appointment_id} | OPD Token: {token_number}\n"
        "Doctor: {doctor_name} ({department})\n"
        "Vel: {slot_date} {slot_time} | {room_no}\n"
        "OPD Fee: Rs. {fee_inr} | UHID: {patient_id}"
    ),
    "en-IN": (
        "ArogyaDesk AI | City Multi-Specialty Hospital\n"
        "Hello {patient_name}, your OPD appointment is confirmed.\n"
        "Appointment ID: {appointment_id} | OPD Token: {token_number}\n"
        "Doctor: {doctor_name} ({department})\n"
        "Time: {slot_date} {slot_time} | {room_no}\n"
        "OPD Fee: Rs. {fee_inr} | UHID: {patient_id}"
    ),
}

LANG_SHORT_NAME: Dict[str, str] = {
    "hi-IN": "Hindi",
    "ta-IN": "Tamil",
    "te-IN": "Telugu",
    "kn-IN": "Kannada",
    "mr-IN": "Marathi",
    "en-IN": "Indian English",
}

WHATSAPP_CANCEL_TEMPLATES: Dict[str, str] = {
    "hi-IN": (
        "Aarogya Desk AI | City Multi-Specialty Hospital\n"
        "Namaste {patient_name}, aapki appointment cancel kar di gayi hai.\n"
        "Cancelled ID: {appointment_id} | Token: {token_number}\n"
        "Doctor: {doctor_name} ({department}) | {slot_date} {slot_time}"
    ),
    "ta-IN": (
        "Aarogya Desk AI | City Multi-Specialty Hospital\n"
        "Vanakkam {patient_name}, unga appointment cancel panniyachu.\n"
        "Cancelled ID: {appointment_id} | Token: {token_number}\n"
        "Doctor: {doctor_name} ({department}) | {slot_date} {slot_time}"
    ),
    "te-IN": (
        "Aarogya Desk AI | City Multi-Specialty Hospital\n"
        "Namaskaram {patient_name}, mee appointment cancel cheyabadindi.\n"
        "Cancelled ID: {appointment_id} | Token: {token_number}\n"
        "Doctor: {doctor_name} ({department}) | {slot_date} {slot_time}"
    ),
    "kn-IN": (
        "Aarogya Desk AI | City Multi-Specialty Hospital\n"
        "Namaskara {patient_name}, nimma appointment cancel maadalagide.\n"
        "Cancelled ID: {appointment_id} | Token: {token_number}\n"
        "Doctor: {doctor_name} ({department}) | {slot_date} {slot_time}"
    ),
    "mr-IN": (
        "Aarogya Desk AI | City Multi-Specialty Hospital\n"
        "Namaskar {patient_name}, tumchi appointment cancel keli ahe.\n"
        "Cancelled ID: {appointment_id} | Token: {token_number}\n"
        "Doctor: {doctor_name} ({department}) | {slot_date} {slot_time}"
    ),
    "en-IN": (
        "Aarogya Desk AI | City Multi-Specialty Hospital\n"
        "Hello {patient_name}, your OPD appointment has been cancelled.\n"
        "Cancelled ID: {appointment_id} | Token: {token_number}\n"
        "Doctor: {doctor_name} ({department}) | {slot_date} {slot_time}"
    ),
}


class ReceptionSessionManager:
    """Manages per-visitor deterministic verification & booking state machines."""

    def __init__(self, database: HospitalDatabase = default_db) -> None:
        self.db = database
        self._sessions: Dict[str, SessionState] = {}

    def get_or_create(self, session_id: str, language: LanguageCode = "ta-IN") -> SessionState:
        if session_id not in self._sessions:
            self._sessions[session_id] = SessionState(session_id=session_id, language=language)
        else:
            self._sessions[session_id].language = language
        return self._sessions[session_id]

    def reset_session(
        self,
        session_id: str,
        language: LanguageCode = "ta-IN",
        preserve_patient: bool = False,
    ) -> SessionState:
        prev = self._sessions.get(session_id) if preserve_patient else None
        verified_patient = prev.verified_patient if prev else None
        self._sessions[session_id] = SessionState(
            session_id=session_id,
            language=language,
            stage="PATIENT_VERIFIED" if verified_patient else "GREETING",
            verified_patient=verified_patient,
        )
        return self._sessions[session_id]

    def bind_logged_in_patient(
        self,
        session_id: str,
        patient_dict: Dict[str, Any],
        language: LanguageCode = "en-IN",
    ) -> SessionState:
        """Bind a mobile-logged-in patient cleanly into the session verification state machine."""
        patient = PatientRecord(**patient_dict)
        state = SessionState(
            session_id=session_id,
            language=language,
            stage="PATIENT_VERIFIED",
            verified_patient=patient,
        )
        action = ActionExecutionRecord(
            tool_name="verify_patient_record()",
            ref_id=patient.patient_id,
            status="OK",
            summary=f"Mobile login verified ({patient.patient_id})",
            badge_color="blue",
            payload=patient.model_dump(),
        )
        state.actions.append(action)
        self._sessions[session_id] = state
        return state

    # ------------------------------------------------------------------
    # Tool 1: verify_patient_record()
    # ------------------------------------------------------------------
    def verify_patient_record(
        self,
        session_id: str,
        phone: Optional[str] = None,
        uhid: Optional[str] = None,
        abha_id: Optional[str] = None,
        full_name: Optional[str] = None,
        age: Optional[int] = None,
        gender: str = "F",
        language: LanguageCode = "ta-IN",
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id, language)
        record_dict, is_returning = self.db.verify_or_register_patient(
            phone=phone,
            uhid=uhid,
            abha_id=abha_id,
            full_name=full_name,
            age=age,
            gender=gender,
            language=language,
        )
        patient = PatientRecord(**record_dict)
        state.verified_patient = patient
        if state.stage == "GREETING":
            state.stage = "PATIENT_VERIFIED"

        summary = (
            "Returning patient & ABHA ID verified in HMIS"
            if is_returning
            else f"New walk-in patient registered ({patient.patient_id}) in HMIS"
        )
        action = ActionExecutionRecord(
            tool_name="verify_patient_record()",
            ref_id=patient.patient_id,
            status="OK",
            summary=summary,
            badge_color="blue",
            payload=patient.model_dump(),
        )
        self._upsert_action(state, action)

        self.db.append_audit_log(
            ref_id=patient.patient_id,
            patient_name=patient.full_name,
            summary=f"{'Returning UHID' if is_returning else 'New UHID'} + ABHA ({LANG_SHORT_NAME.get(language, language)})",
            language=language,
            status="VERIFIED",
        )
        event_bus.publish(
            "patient_verified",
            {"patient_id": patient.patient_id, "full_name": patient.full_name},
        )

        return {
            "verified": True,
            "patient": patient.model_dump(),
            "action": action.model_dump(),
        }

    # ------------------------------------------------------------------
    # Tool 2: check_doctor_availability()
    # ------------------------------------------------------------------
    def check_doctor_availability(
        self,
        session_id: str,
        doctor_name: Optional[str] = None,
        department: Optional[str] = None,
        preferred_time: Optional[str] = None,
        slot_date: Optional[str] = None,
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id)
        open_slots = self.db.query_available_slots(
            doctor_name=doctor_name,
            department=department,
            preferred_time=preferred_time,
            slot_date=slot_date,
        )

        # If exact preferred time/date is locked or passed, return remaining open slots (including Tomorrow)
        fallback_used = False
        if not open_slots and (doctor_name or department):
            open_slots = self.db.query_available_slots(
                doctor_name=doctor_name,
                department=department,
                slot_date=slot_date,
            )
            if not open_slots and slot_date:
                open_slots = self.db.query_available_slots(
                    doctor_name=doctor_name,
                    department=department,
                )
            fallback_used = True

        if not open_slots:
            return {
                "available": False,
                "slots": [],
                "message": "No open OPD slots found for Today or Tomorrow matching that request.",
            }

        top_slot = DoctorSlot(**open_slots[0])
        state.checked_slot = top_slot
        if state.stage in ("GREETING", "PATIENT_VERIFIED"):
            state.stage = "SLOTS_CHECKED"

        summary = f"{top_slot.doctor_name} {top_slot.slot_date} {top_slot.slot_time} slot available ({top_slot.room_no})"
        if fallback_used and preferred_time:
            summary = f"Requested {preferred_time} unavailable; next open: {top_slot.doctor_name} {top_slot.slot_date} {top_slot.slot_time}"

        action = ActionExecutionRecord(
            tool_name="check_doctor_availability()",
            ref_id=top_slot.slot_id,
            status="OK",
            summary=summary,
            badge_color="green",
            payload={"selected_slot": top_slot.model_dump(), "open_count": len(open_slots)},
        )
        self._upsert_action(state, action)

        return {
            "available": True,
            "recommended_slot": top_slot.model_dump(),
            "open_slots": open_slots[:12],
            "fallback_used": fallback_used,
            "action": action.model_dump(),
        }

    # ------------------------------------------------------------------
    # Tool 3: book_doctor_appointment() — GATED BY VERIFICATION STATE MACHINE
    # ------------------------------------------------------------------
    def book_doctor_appointment(
        self,
        session_id: str,
        slot_id: str,
        patient_id: Optional[str] = None,
        language: LanguageCode = "ta-IN",
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id, language)

        # Deterministic State Machine Guard: BLOCK slot lock unless patient is verified!
        effective_pid = patient_id or (state.verified_patient.patient_id if state.verified_patient else None)
        if not effective_pid or (state.verified_patient is None and self.db.get_patient(effective_pid) is None):
            blocked_action = ActionExecutionRecord(
                tool_name="book_doctor_appointment()",
                ref_id="BLOCKED",
                status="BLOCKED",
                summary="State machine blocked booking: verify_patient_record() must pass first",
                badge_color="red",
            )
            self._upsert_action(state, blocked_action)
            return {
                "booked": False,
                "error": "PATIENT_NOT_VERIFIED",
                "message": "Cannot lock doctor slot until patient identity is verified via verify_patient_record().",
                "action": blocked_action.model_dump(),
            }

        apt_dict, err = self.db.atomic_book_slot(
            patient_id=effective_pid,
            slot_id=slot_id,
            language=language,
        )
        if err or not apt_dict:
            blocked_action = ActionExecutionRecord(
                tool_name="book_doctor_appointment()",
                ref_id=slot_id,
                status="BLOCKED",
                summary=err or "Slot just booked — please choose another available time",
                badge_color="red",
            )
            self._upsert_action(state, blocked_action)
            return {
                "booked": False,
                "status": "SLOT_UNAVAILABLE",
                "error": "SLOT_UNAVAILABLE",
                "message": err or "Slot just booked — please choose another available time.",
                "action": blocked_action.model_dump(),
            }

        confirmation = AppointmentConfirmation(**apt_dict)
        state.booked_appointment = confirmation
        state.cancelled_appointment = None
        state.stage = "BOOKED"

        action = ActionExecutionRecord(
            tool_name="book_doctor_appointment()",
            ref_id=confirmation.appointment_id,
            status="OK",
            summary=f"Slot locked atomically (Token {confirmation.token_number}, {confirmation.room_no.replace('Room ', 'Rm ')})",
            badge_color="teal",
            payload=confirmation.model_dump(),
        )
        self._upsert_action(state, action)

        lang_short = LANG_SHORT_NAME.get(language, language)
        dept_short = confirmation.department[:6] if len(confirmation.department) > 6 else confirmation.department
        self.db.append_audit_log(
            ref_id=confirmation.appointment_id,
            patient_name=confirmation.patient_name,
            summary=f"{confirmation.doctor_name} ({dept_short} / {lang_short})",
            language=language,
            status="BOOKED",
        )

        # Publish real-time post-commit booking event so Patient & Admin slot grids update instantaneously
        event_bus.publish(
            "slot_booked",
            {
                "slot_id": confirmation.slot_id,
                "appointment_id": confirmation.appointment_id,
                "token_number": confirmation.token_number,
                "doctor_name": confirmation.doctor_name,
                "department": confirmation.department,
                "slot_time": confirmation.slot_time,
                "room_no": confirmation.room_no,
                "patient_id": confirmation.patient_id,
                "patient_name": confirmation.patient_name,
                "queue_status": confirmation.queue_status,
            },
        )

        # AUTOMATIC WhatsApp confirmation + NABH audit immediately upon atomic booking confirmation!
        auto_whatsapp = self.send_appointment_confirmation(
            session_id=session_id,
            appointment_id=confirmation.appointment_id,
            language=language,
            channel="WhatsApp",
        )
        msg_id = auto_whatsapp.get("dispatch", {}).get("message_id", "MSG-AUTO")
        self.log_reception_audit(
            session_id=session_id,
            ref_id=msg_id,
            patient_name=confirmation.patient_name,
            summary=f"{confirmation.doctor_name} ({dept_short} / {lang_short})",
            language=language,
            status="WHATSAPP",
        )

        return {
            "booked": True,
            "status": "BOOKED",
            "appointment": confirmation.model_dump(),
            "auto_whatsapp_dispatched": auto_whatsapp.get("dispatched", False),
            "whatsapp_confirmed": auto_whatsapp.get("sent", False),
            "whatsapp_dispatch": auto_whatsapp.get("dispatch"),
            "action": action.model_dump(),
        }

    # ------------------------------------------------------------------
    # Tool 4: send_appointment_confirmation() — Idempotent + Auto-Fallback
    # ------------------------------------------------------------------
    def send_appointment_confirmation(
        self,
        session_id: str,
        appointment_id: str = "",
        language: LanguageCode = "ta-IN",
        channel: str = "WhatsApp",
        phone_override: Optional[str] = None,
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id, language)
        target_apt_id = (appointment_id or "").strip()
        apt = self.db.get_appointment(target_apt_id) if target_apt_id else None
        # Fallback to current session's booked appointment if Live model omitted/misformatted APT ID
        if not apt and state.booked_appointment:
            target_apt_id = state.booked_appointment.appointment_id
            apt = self.db.get_appointment(target_apt_id)
        if not apt:
            return {
                "sent": False,
                "error": f"Appointment {appointment_id or '(none)'} not found.",
            }

        # Idempotency guard: if already automatically dispatched for this appointment (and no custom phone override),
        # return the existing dispatch so Gemini Live calling Tool 4 explicitly never sends duplicate WhatsApps!
        if (
            not phone_override
            and state.whatsapp_dispatch
            and state.whatsapp_dispatch.appointment_id == apt["appointment_id"]
            and state.whatsapp_dispatch.language == language
        ):
            existing = state.whatsapp_dispatch
            return {
                "sent": existing.delivery_status == "DELIVERED",
                "dispatched": True,
                "already_dispatched": True,
                "dispatch": existing.model_dump(),
            }

        template = WHATSAPP_TEMPLATES.get(language, WHATSAPP_TEMPLATES["en-IN"])
        localized_msg = template.format(
            patient_name=apt["patient_name"],
            appointment_id=apt["appointment_id"],
            token_number=apt["token_number"],
            doctor_name=apt["doctor_name"],
            department=apt["department"],
            slot_date=apt["slot_date"],
            slot_time=apt["slot_time"],
            room_no=apt["room_no"],
            fee_inr=apt["fee_inr"],
            patient_id=apt["patient_id"],
        )

        target_raw_phone = (phone_override or "").strip() or apt.get("phone_raw") or ""
        recipient_masked = mask_phone(target_raw_phone) if phone_override else apt["phone_masked"]

        # 6 dynamic parameters for Meta-approved production utility template (`arogyadesk_opd_confirmation`)
        template_params = [
            apt["patient_name"],
            apt["appointment_id"],
            apt["token_number"],
            f"{apt['doctor_name']} ({apt['department']})",
            f"{apt['slot_date']} {apt['slot_time']} — {apt['room_no']}",
            apt["patient_id"],
        ]

        # Dispatch via Official Meta WhatsApp Cloud API + generate wa.me fallback link
        gateway_res = dispatch_whatsapp_message(
            raw_phone=target_raw_phone,
            message_text=localized_msg,
            channel=channel,
            language=language,
            template_params=template_params,
        )

        msg_id, dispatched_at = self.db.record_whatsapp_dispatch(
            apt["appointment_id"],
            localized_msg,
            provider_message_id=gateway_res.get("provider_message_id"),
            delivery_status=gateway_res["delivery_status"],
        )
        dispatch = WhatsAppDispatch(
            message_id=msg_id,
            appointment_id=apt["appointment_id"],
            patient_id=apt["patient_id"],
            channel="SMS" if channel == "SMS" else "WhatsApp",
            language=language,
            recipient_masked=recipient_masked,
            localized_message=localized_msg,
            dispatched_at=dispatched_at,
            provider=gateway_res["provider"],
            delivery_status=gateway_res["delivery_status"],
            provider_message_id=gateway_res.get("provider_message_id"),
            wa_me_url=gateway_res.get("wa_me_url"),
            error=gateway_res.get("error"),
        )
        state.whatsapp_dispatch = dispatch

        lang_short = LANG_SHORT_NAME.get(language, language)
        if gateway_res["delivery_status"] == "DELIVERED":
            summary = f"{lang_short} WhatsApp delivered via {gateway_res['provider']}"
        elif gateway_res["delivery_status"] == "FAILED_FALLBACK_LINK":
            summary = f"{lang_short} WhatsApp gateway error — wa.me direct link ready"
        else:
            summary = f"{lang_short} WhatsApp token ready (configure Meta Cloud API or use direct wa.me link)"

        action = ActionExecutionRecord(
            tool_name="send_appointment_confirmation()",
            ref_id=msg_id,
            status="OK",
            summary=summary,
            badge_color="amber",
            payload=dispatch.model_dump(),
        )
        self._upsert_action(state, action)
        event_bus.publish(
            "whatsapp_updated",
            {
                "appointment_id": apt["appointment_id"],
                "message_id": msg_id,
                "delivery_status": gateway_res["delivery_status"],
                "provider": gateway_res["provider"],
            },
        )

        return {
            "sent": gateway_res["delivery_status"] == "DELIVERED",
            "dispatched": True,
            "dispatch": dispatch.model_dump(),
            "action": action.model_dump(),
        }

    # ------------------------------------------------------------------
    # Tool 5: log_reception_audit()
    # ------------------------------------------------------------------
    def log_reception_audit(
        self,
        session_id: str,
        ref_id: str,
        patient_name: str,
        summary: str,
        language: LanguageCode = "ta-IN",
        status: str = "WHATSAPP",
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id, language)
        entry = self.db.append_audit_log(
            ref_id=ref_id,
            patient_name=patient_name,
            summary=summary,
            language=language,
            status=status,
        )
        action = ActionExecutionRecord(
            tool_name="log_reception_audit()",
            ref_id=entry["audit_id"],
            status="OK",
            summary="Immutable NABH / ABDM audit row logged to BigQuery",
            badge_color="purple",
            payload=entry,
        )
        self._upsert_action(state, action)
        return {
            "logged": True,
            "audit": entry,
            "action": action.model_dump(),
        }

    # ------------------------------------------------------------------
    # Tool 6: get_patient_appointments() — List Verified Patient's Active Bookings
    # ------------------------------------------------------------------
    def get_patient_appointments(
        self,
        session_id: str,
        patient_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id)
        effective_pid = patient_id or (state.verified_patient.patient_id if state.verified_patient else None)
        if not effective_pid:
            return {
                "found": False,
                "error": "PATIENT_NOT_VERIFIED",
                "appointments": [],
                "message": "Please verify patient identity before checking appointments.",
            }
        rows = self.db.list_patient_appointments(effective_pid)
        safe_apts = [
            {
                "appointment_id": r["appointment_id"],
                "token_number": r["token_number"],
                "slot_id": r["slot_id"],
                "doctor_name": r["doctor_name"],
                "department": r["department"],
                "room_no": r["room_no"],
                "slot_time": r["slot_time"],
                "slot_date": r["slot_date"],
                "fee_inr": r["fee_inr"],
                "queue_status": r.get("queue_status", "Waiting"),
            }
            for r in rows
        ]
        return {
            "found": len(safe_apts) > 0,
            "count": len(safe_apts),
            "appointments": safe_apts,
        }

    # ------------------------------------------------------------------
    # Tool 7: cancel_doctor_appointment() — Atomic Slot Release + SSE + WhatsApp
    # ------------------------------------------------------------------
    def cancel_doctor_appointment(
        self,
        session_id: str,
        appointment_id: Optional[str] = None,
        patient_id: Optional[str] = None,
        doctor_name: Optional[str] = None,
        slot_time: Optional[str] = None,
        reason: Optional[str] = None,
        language: LanguageCode = "ta-IN",
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id, language)
        effective_pid = patient_id or (state.verified_patient.patient_id if state.verified_patient else None)
        if not effective_pid or (state.verified_patient is None and self.db.get_patient(effective_pid) is None):
            return {
                "cancelled": False,
                "error": "PATIENT_NOT_VERIFIED",
                "message": "Cannot cancel appointment until patient identity is verified.",
            }

        cancelled_dict, err = self.db.atomic_cancel_appointment(
            patient_id=effective_pid,
            appointment_id=appointment_id,
            doctor_name=doctor_name,
            slot_time=slot_time,
        )
        if err or not cancelled_dict:
            return {
                "cancelled": False,
                "error": "APPOINTMENT_NOT_FOUND",
                "message": err or "No matching active appointment found to cancel.",
            }

        # Send localized WhatsApp cancellation confirmation via official Meta Cloud API
        tpl = WHATSAPP_CANCEL_TEMPLATES.get(language, WHATSAPP_CANCEL_TEMPLATES["en-IN"])
        cancel_msg = tpl.format(
            patient_name=cancelled_dict["patient_name"],
            appointment_id=cancelled_dict["appointment_id"],
            token_number=cancelled_dict["token_number"],
            doctor_name=cancelled_dict["doctor_name"],
            department=cancelled_dict["department"],
            slot_date=cancelled_dict["slot_date"],
            slot_time=cancelled_dict["slot_time"],
        )
        wa_res = dispatch_whatsapp_message(
            raw_phone=cancelled_dict.get("phone_raw") or "",
            message_text=cancel_msg,
            channel="WhatsApp",
            language=language,
        )

        cancelled_model = CancelledAppointment(
            appointment_id=cancelled_dict["appointment_id"],
            token_number=cancelled_dict["token_number"],
            patient_id=cancelled_dict["patient_id"],
            patient_name=cancelled_dict["patient_name"],
            slot_id=cancelled_dict["slot_id"],
            doctor_name=cancelled_dict["doctor_name"],
            department=cancelled_dict["department"],
            slot_time=cancelled_dict["slot_time"],
            slot_date=cancelled_dict["slot_date"],
            room_no=cancelled_dict["room_no"],
            language=language,
            cancelled_at=cancelled_dict["cancelled_at"],
            reason=reason,
            whatsapp_delivery_status=wa_res.get("delivery_status"),
            whatsapp_recipient_masked=cancelled_dict.get("phone_masked"),
            whatsapp_error=wa_res.get("error"),
        )

        if state.booked_appointment and state.booked_appointment.appointment_id == cancelled_model.appointment_id:
            state.booked_appointment = None
            state.whatsapp_dispatch = None
        state.cancelled_appointment = cancelled_model
        state.stage = "CANCELLED"

        lang_short = LANG_SHORT_NAME.get(language, language)
        action = ActionExecutionRecord(
            tool_name="cancel_doctor_appointment()",
            ref_id=cancelled_model.appointment_id,
            status="OK",
            summary=f"Cancelled {cancelled_model.doctor_name} {cancelled_model.slot_time}; slot released",
            badge_color="amber",
            payload=cancelled_model.model_dump(),
        )
        self._upsert_action(state, action)

        self.db.append_audit_log(
            ref_id=cancelled_model.appointment_id,
            patient_name=cancelled_model.patient_name,
            summary=f"Cancelled {cancelled_model.doctor_name} {cancelled_model.slot_time} ({lang_short})",
            language=language,
            status="CANCELLED",
        )

        # Broadcast real-time SSE event so Admin Portal & slot grids flip Red -> Green instantaneously!
        event_bus.publish(
            "slot_cancelled",
            {
                "appointment_id": cancelled_model.appointment_id,
                "slot_id": cancelled_model.slot_id,
                "token_number": cancelled_model.token_number,
                "doctor_name": cancelled_model.doctor_name,
                "slot_time": cancelled_model.slot_time,
                "patient_id": cancelled_model.patient_id,
            },
        )

        return {
            "cancelled": True,
            "appointment": cancelled_model.model_dump(),
            "whatsapp_confirmed": wa_res.get("delivery_status") == "DELIVERED",
            "whatsapp_delivery_status": wa_res.get("delivery_status"),
            "action": action.model_dump(),
        }

    # ------------------------------------------------------------------
    # Human-in-the-Loop (HITL) Staff Handoff
    # ------------------------------------------------------------------
    def trigger_staff_handoff(
        self,
        session_id: str,
        reason: str,
        language: LanguageCode = "ta-IN",
        urgent: bool = False,
    ) -> Dict[str, Any]:
        state = self.get_or_create(session_id, language)
        state.stage = "STAFF_HANDOFF"
        state.staff_handoff_reason = reason
        state.guardrail_triggered = urgent

        patient_name = state.verified_patient.full_name if state.verified_patient else "Walk-In Visitor"
        entry = self.db.append_audit_log(
            ref_id="HITL-DESK",
            patient_name=patient_name,
            summary=f"{'URGENT TRIAGE' if urgent else 'Front Staff Handoff'}: {reason}",
            language=language,
            status="HANDOFF",
        )
        action = ActionExecutionRecord(
            tool_name="call_front_staff()",
            ref_id=entry["audit_id"],
            status="ESCALATED",
            summary=f"{'Emergency Triage alerted' if urgent else 'Front Reception Staff paged'}",
            badge_color="red",
            payload=entry,
        )
        self._upsert_action(state, action)
        event_bus.publish(
            "staff_handoff",
            {"patient_name": patient_name, "reason": reason, "urgent": urgent},
        )
        return {
            "escalated": True,
            "audit": entry,
            "session_state": state.model_dump(),
        }

    @staticmethod
    def _upsert_action(state: SessionState, action: ActionExecutionRecord) -> None:
        state.actions = [a for a in state.actions if a.tool_name != action.tool_name]
        state.actions.append(action)


session_manager = ReceptionSessionManager()
