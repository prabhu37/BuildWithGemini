"""Comprehensive automated tests for ArogyaDesk AI FastAPI Receptionist Engine."""

from __future__ import annotations

import os
import sys
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

# Use an isolated temporary SQLite DB for tests
TEST_DB = Path(__file__).resolve().parent / "_test_arogyadesk.db"
if TEST_DB.exists():
    TEST_DB.unlink()
os.environ["AROGYADESK_DB_PATH"] = str(TEST_DB)
os.environ["GEMINI_API_KEY"] = ""
os.environ["GOOGLE_GENAI_USE_VERTEXAI"] = "false"
os.environ["GCP_SERVICE_ACCOUNT_JSON"] = ""
os.environ["WHATSAPP_ACCESS_TOKEN"] = ""
os.environ["WHATSAPP_PHONE_NUMBER_ID"] = ""
os.environ["WHATSAPP_DEMO_RECIPIENT_PHONE"] = ""
os.environ["WHATSAPP_WEBHOOK_VERIFY_TOKEN"] = "test-verify-token"
os.environ["WHATSAPP_APP_SECRET"] = "test-meta-secret"
os.environ["AROGYADESK_IGNORE_PAST_SLOTS"] = "true"

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app  # noqa: E402
from app.guardrails import mask_pii_in_text, evaluate_safety_guardrail  # noqa: E402


client = TestClient(app)


def teardown_module() -> None:
    for suffix in ("", "-wal", "-shm"):
        p = Path(f"{TEST_DB}{suffix}")
        if p.exists():
            p.unlink()


def test_health_and_config() -> None:
    res = client.get("/api/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["gemini_live_model"] == "gemini-3.8-live"
    assert len(body["languages"]) == 6

    cfg = client.get("/api/config")
    assert cfg.status_code == 200
    assert cfg.json()["unit_economics"]["cost_per_booking_inr"] == 2.45


def test_roster_pdf_zero_truncation_and_md5_cache() -> None:
    # First ingest -> cache miss
    r1 = client.post("/api/roster/ingest-sample")
    assert r1.status_code == 200
    d1 = r1.json()
    assert d1["cache_hit"] is False
    assert d1["zero_truncation_verified"] is True
    assert d1["doctors_loaded"] >= 7
    assert d1["slots_loaded"] >= 20
    assert d1["rules_count"] >= 5

    # Second ingest of identical PDF -> MD5 cache HIT at INR 0 repeat LLM cost!
    r2 = client.post("/api/roster/ingest-sample")
    assert r2.status_code == 200
    d2 = r2.json()
    assert d2["cache_hit"] is True
    assert d2["md5_hash"] == d1["md5_hash"]
    assert d2["llm_token_cost_inr"] == 0.0


def test_state_machine_blocks_unverified_booking() -> None:
    res = client.post(
        "/api/tools/book-appointment",
        json={
            "session_id": "unverified-visitor",
            "slot_id": "SLT-204A",
            "language": "ta-IN",
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["booked"] is False
    assert data["error"] == "PATIENT_NOT_VERIFIED"


def test_slide6_tamil_walkin_full_5_tool_flow_and_atomic_zero_double_booking() -> None:
    # Exact Slide 6 & Slide 11 demo walkthrough
    res = client.post(
        "/api/agent/turn",
        json={
            "session_id": "slide6-demo",
            "language": "ta-IN",
            "utterance": "Naan Lakshmi, phone 9840112412. Dr. Priya-ku 11:30 appointment venum.",
            "reset_session": True,
        },
    )
    assert res.status_code == 200
    data = res.json()
    assert data["intent"] == "booking_confirmed"
    assert "98xxx-xx412" in data["patient_transcript_masked"]
    assert "9840112412" not in data["patient_transcript_masked"]

    state = data["session_state"]
    assert state["stage"] == "BOOKED"
    assert state["verified_patient"]["patient_id"] == "PAT-9042"
    assert state["booked_appointment"]["slot_id"] == "SLT-204B"
    assert state["booked_appointment"]["appointment_id"] == "APT-4821"
    assert state["booked_appointment"]["token_number"] == "#C-108"
    assert state["booked_appointment"]["room_no"] == "Room 204"
    assert state["whatsapp_dispatch"]["message_id"] == "MSG-9015"

    tool_names = [a["tool_name"] for a in data["executed_actions"]]
    assert "verify_patient_record()" in tool_names
    assert "check_doctor_availability()" in tool_names
    assert "book_doctor_appointment()" in tool_names
    assert "send_appointment_confirmation()" in tool_names
    assert "log_reception_audit()" in tool_names

    # Atomic Zero-Double-Booking: another verified patient trying to lock SLT-204B MUST fail
    client.post(
        "/api/tools/verify-patient",
        json={"session_id": "rival-visitor", "phone": "9811223344", "language": "hi-IN"},
    )
    conflict = client.post(
        "/api/tools/book-appointment",
        json={"session_id": "rival-visitor", "slot_id": "SLT-204B", "language": "hi-IN"},
    )
    assert conflict.status_code == 200
    assert conflict.json()["booked"] is False
    assert conflict.json()["error"] == "SLOT_UNAVAILABLE"


def test_non_diagnostic_and_emergency_guardrails_and_pii_masking() -> None:
    assert "98xxx-xx412" in mask_pii_in_text("Call me on 9840112412")
    assert "xx-xxxx-xxxx-9042" in mask_pii_in_text("ABHA 91-4821-3390-9042")

    status, _ = evaluate_safety_guardrail("Can you prescribe a tablet dosage for fever?", "en-IN")
    assert status == "NON_DIAGNOSTIC"

    res_rx = client.post(
        "/api/agent/turn",
        json={
            "session_id": "guard-test",
            "language": "en-IN",
            "utterance": "Please diagnose my fever and tell me which antibiotic dosage to take.",
        },
    )
    assert res_rx.status_code == 200
    assert res_rx.json()["guardrail_blocked"] is True
    assert res_rx.json()["intent"] == "non_diagnostic_refusal"

    res_er = client.post(
        "/api/agent/turn",
        json={
            "session_id": "er-test",
            "language": "hi-IN",
            "utterance": "Seene mein dard aur chest pain ho raha hai!",
        },
    )
    assert res_er.status_code == 200
    assert res_er.json()["guardrail_blocked"] is True
    assert res_er.json()["staff_handoff"] is True
    assert res_er.json()["intent"] == "emergency_escalation"


def test_ops_digest_and_nabh_csv_export_and_tv_queue() -> None:
    ops = client.get("/api/ops/digest")
    assert ops.status_code == 200
    d = ops.json()
    assert d["patients_verified"] >= 264
    assert d["doctor_slots_booked"] >= 248
    assert len(d["languages_breakdown"]) == 5
    assert len(d["audit_log"]) >= 4

    csv_res = client.get("/api/ops/audit/export")
    assert csv_res.status_code == 200
    assert "audit_id" in csv_res.text
    assert "APT-4821" in csv_res.text

    tv = client.get("/api/queue/tv")
    assert tv.status_code == 200
    assert len(tv.json()["tokens"]) >= 1


def test_booking_auto_dispatches_whatsapp_and_is_idempotent() -> None:
    client.post(
        "/api/tools/verify-patient",
        json={"session_id": "auto-wa-test", "phone": "9811223344", "language": "hi-IN"},
    )
    book = client.post(
        "/api/tools/book-appointment",
        json={"session_id": "auto-wa-test", "slot_id": "SLT-108A", "language": "hi-IN"},
    ).json()
    assert book["booked"] is True
    assert book["auto_whatsapp_dispatched"] is True
    first_msg_id = book["whatsapp_dispatch"]["message_id"]
    assert first_msg_id.startswith("MSG-")
    assert book["whatsapp_dispatch"]["wa_me_url"].startswith("https://wa.me/919811223344?text=")

    # Calling send-confirmation again for same appointment without override returns existing MSG-xxxx (no duplicates)
    second = client.post(
        "/api/tools/send-confirmation",
        json={
            "session_id": "auto-wa-test",
            "appointment_id": book["appointment"]["appointment_id"],
            "language": "hi-IN",
        },
    ).json()
    assert second["dispatched"] is True
    assert second.get("already_dispatched") is True
    assert second["dispatch"]["message_id"] == first_msg_id


def test_meta_whatsapp_production_webhook_and_template_builder() -> None:
    import hashlib
    import hmac
    import json
    from app.whatsapp_service import build_utility_template_payload

    # 1. Verify multilingual utility template payload construction
    tpl = build_utility_template_payload(
        to_e164="919865194939",
        template_name="arogyadesk_opd_confirmation",
        language="ta-IN",
        template_params=["Prabhakaran", "APT-4821", "#G-108", "Dr. Karthik Rao", "Today 04:00 PM", "PAT-9048"],
    )
    assert tpl["type"] == "template"
    assert tpl["template"]["language"]["code"] == "ta"
    assert len(tpl["template"]["components"][0]["parameters"]) == 6

    # 2. Verify Meta webhook GET challenge handshake
    ok_verify = client.get(
        "/api/whatsapp/webhook",
        params={"hub.mode": "subscribe", "hub.verify_token": "test-verify-token", "hub.challenge": "998877"},
    )
    assert ok_verify.status_code == 200
    assert ok_verify.text == "998877"

    bad_verify = client.get(
        "/api/whatsapp/webhook",
        params={"hub.mode": "subscribe", "hub.verify_token": "wrong", "hub.challenge": "998877"},
    )
    assert bad_verify.status_code == 403

    # 3. Verify Meta webhook POST HMAC-SHA256 signature verification
    webhook_body = json.dumps(
        {
            "entry": [
                {
                    "changes": [
                        {
                            "value": {
                                "statuses": [
                                    {
                                        "id": "wamid.test123",
                                        "status": "delivered",
                                        "recipient_id": "919865194939",
                                        "timestamp": "1733500000",
                                    }
                                ]
                            }
                        }
                    ]
                }
            ]
        }
    ).encode("utf-8")

    bad_sig = client.post(
        "/api/whatsapp/webhook",
        content=webhook_body,
        headers={"Content-Type": "application/json", "X-Hub-Signature-256": "sha256=deadbeef"},
    )
    assert bad_sig.status_code == 403

    good_sig_val = "sha256=" + hmac.new(b"test-meta-secret", webhook_body, hashlib.sha256).hexdigest()
    good_res = client.post(
        "/api/whatsapp/webhook",
        content=webhook_body,
        headers={"Content-Type": "application/json", "X-Hub-Signature-256": good_sig_val},
    )
    assert good_res.status_code == 200
    assert good_res.json()["receipts_processed"] == 1


def test_two_portal_login_admin_overview_and_queue_progression() -> None:
    # 1. Patient mobile login (demo flow without OTP)
    bad_mobile = client.post("/api/auth/patient-login", json={"mobile_number": "12345"})
    assert bad_mobile.status_code == 422 or bad_mobile.status_code == 400

    p_login = client.post(
        "/api/auth/patient-login",
        json={"mobile_number": "9840112412", "language": "ta-IN"},
    )
    assert p_login.status_code == 200
    p_data = p_login.json()
    assert p_data["authenticated"] is True
    assert p_data["role"] == "patient"
    assert p_data["patient"]["patient_id"] == "PAT-9042"
    assert p_data["session_state"]["stage"] == "PATIENT_VERIFIED"

    # 2. Admin mobile login (demo flow without OTP)
    a_login = client.post(
        "/api/auth/admin-login",
        json={"mobile_number": "9800011122", "staff_name": "Reception Lead"},
    )
    assert a_login.status_code == 200
    assert a_login.json()["role"] == "admin"
    assert a_login.json()["staff_name"] == "Reception Lead"

    # 3. Admin overview KPIs & shared slot occupancy
    ov = client.get("/api/admin/overview")
    assert ov.status_code == 200
    ov_data = ov.json()
    assert ov_data["kpis"]["total_doctors"] >= 7
    assert ov_data["kpis"]["total_bookings_today"] >= 1
    assert ov_data["kpis"]["slots_occupied"] >= 1
    assert len(ov_data["today_appointments"]) >= 1

    # 4. Queue status progression (Waiting -> Called -> In consultation -> Completed)
    apt_id = ov_data["today_appointments"][0]["appointment_id"]
    for st in ("Called", "In consultation", "Completed"):
        upd = client.patch(f"/api/admin/queue/{apt_id}", json={"queue_status": st})
        assert upd.status_code == 200
        assert upd.json()["appointment"]["queue_status"] == st

    # 5. Admin privacy-safe patient records
    pts = client.get("/api/admin/patients")
    assert pts.status_code == 200
    assert pts.json()["count"] >= 6
    assert all("phone_raw" not in p for p in pts.json()["patients"])


def test_current_time_past_slot_enforcement_and_evening_slots_till_8pm() -> None:
    from datetime import datetime
    from app.db import decorate_slot, is_slot_in_past, parse_slot_minutes

    # Verify all 7 doctors have evening slots up to 08:00 PM for BOTH Today & Tomorrow in chronological order
    docs_res = client.get("/api/roster/doctors").json()
    docs = docs_res["doctors"]
    assert len(docs) == 7
    for doc in docs:
        today_slots = [s for s in doc["slots"] if s["slot_date"] == "Today"]
        tmr_slots = [s for s in doc["slots"] if s["slot_date"] == "Tomorrow"]
        assert len(today_slots) >= 7
        assert len(tmr_slots) == len(today_slots)
        today_times = [s["slot_time"] for s in today_slots]
        tmr_times = [s["slot_time"] for s in tmr_slots]
        assert "08:00 PM" in today_times, f"{doc['doctor_name']} missing Today 08:00 PM slot"
        assert "08:00 PM" in tmr_times, f"{doc['doctor_name']} missing Tomorrow 08:00 PM slot"
        assert [parse_slot_minutes(t) for t in today_times] == sorted(parse_slot_minutes(t) for t in today_times)
        assert [parse_slot_minutes(t) for t in tmr_times] == sorted(parse_slot_minutes(t) for t in tmr_times)

    # Verify Tomorrow slots are NEVER marked past even late at night (10:30 PM)
    late_night = datetime(2026, 12, 6, 22, 30, 0)
    assert is_slot_in_past("10:30 AM", "Today", now=late_night, enforce_current_time=True) is True
    assert is_slot_in_past("10:30 AM", "Tomorrow", now=late_night, enforce_current_time=True) is False

    # Verify conversational booking for Tomorrow ("naleikku" / "tomorrow")
    tmr_turn = client.post(
        "/api/agent/turn",
        json={
            "session_id": "tmr-booking-test",
            "language": "ta-IN",
            "utterance": "Naan Lakshmi, phone 9840112412. Dr. Priya-ku tomorrow 10:30 AM appointment venum.",
            "reset_session": True,
        },
    ).json()
    assert tmr_turn["intent"] == "booking_confirmed"
    assert tmr_turn["session_state"]["booked_appointment"]["slot_date"] == "Tomorrow"
    assert tmr_turn["session_state"]["booked_appointment"]["slot_time"] == "10:30 AM"

    # Verify current-time past detection at 6:05 PM local time
    fake_now = datetime(2026, 12, 6, 18, 5, 0)
    assert is_slot_in_past("10:30 AM", "Today", now=fake_now, enforce_current_time=True) is True
    assert is_slot_in_past("04:00 PM", "Today", now=fake_now, enforce_current_time=True) is True
    assert is_slot_in_past("06:00 PM", "Today", now=fake_now, enforce_current_time=True) is True
    assert is_slot_in_past("06:30 PM", "Today", now=fake_now, enforce_current_time=True) is False
    assert is_slot_in_past("08:00 PM", "Today", now=fake_now, enforce_current_time=True) is False

    # Decorate respects LOCKED (booked) vs PAST (unbooked in past) vs AVAILABLE (upcoming)
    os.environ["AROGYADESK_IGNORE_PAST_SLOTS"] = "false"
    try:
        past_avail = decorate_slot({"slot_time": "10:30 AM", "slot_date": "Today", "status": "AVAILABLE"}, now=fake_now)
        assert past_avail["status"] == "PAST"
        assert past_avail["is_past"] is True

        past_booked = decorate_slot({"slot_time": "04:00 PM", "slot_date": "Today", "status": "LOCKED"}, now=fake_now)
        assert past_booked["status"] == "LOCKED"

        future_avail = decorate_slot({"slot_time": "07:15 PM", "slot_date": "Today", "status": "AVAILABLE"}, now=fake_now)
        assert future_avail["status"] == "AVAILABLE"
        assert future_avail["is_past"] is False
    finally:
        os.environ["AROGYADESK_IGNORE_PAST_SLOTS"] = "true"


def test_voice_and_tool_appointment_cancellation_releases_slot() -> None:
    # 1. Patient logs in & books Dr. Priya Menon 08:00 PM
    login = client.post(
        "/api/auth/patient-login",
        json={"mobile_number": "9840112412", "full_name": "Lakshmi N.", "language": "ta-IN"},
    ).json()
    sid = login["session_id"]
    pid = login["patient"]["patient_id"]

    book = client.post(
        "/api/tools/book-appointment",
        json={"session_id": sid, "patient_id": pid, "slot_id": "SLT-204H", "language": "ta-IN"},
    ).json()
    assert book["booked"] is True
    apt_id = book["appointment"]["appointment_id"]

    # 2. List active appointments for patient
    listed = client.post(
        "/api/tools/patient-appointments",
        json={"session_id": sid, "patient_id": pid},
    ).json()
    assert listed["found"] is True
    assert any(a["appointment_id"] == apt_id for a in listed["appointments"])

    # 3. Cancel via conversational turn ("cancel pannunga")
    cancel_turn = client.post(
        "/api/agent/turn",
        json={
            "session_id": sid,
            "language": "ta-IN",
            "utterance": f"Ennoda appointment {apt_id} cancel pannunga",
        },
    ).json()
    assert cancel_turn["intent"] == "appointment_cancelled"
    assert cancel_turn["session_state"]["stage"] == "CANCELLED"
    assert cancel_turn["session_state"]["cancelled_appointment"]["appointment_id"] == apt_id

    # 4. Verify slot SLT-204H is released back to AVAILABLE so it can be booked again!
    docs = client.get("/api/roster/doctors").json()["doctors"]
    priya = next(d for d in docs if d["doctor_id"] == "DOC-CARD-01")
    slt = next(s for s in priya["slots"] if s["slot_id"] == "SLT-204H")
    assert slt["status"] == "AVAILABLE"
