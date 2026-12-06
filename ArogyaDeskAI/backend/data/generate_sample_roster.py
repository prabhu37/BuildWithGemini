"""Generate a realistic City Multi-Specialty Hospital OPD Doctor Roster & Policy PDF.

Uses PyMuPDF (fitz) so judges can upload this exact PDF (and re-upload to verify
MD5 content-hash deduplication at INR 0 repeat LLM token cost).
"""

from __future__ import annotations

from pathlib import Path
import pymupdf


ROSTER_SECTIONS = [
    (
        "CITY MULTI-SPECIALTY HOSPITAL — OPD DOCTOR ROSTER & DESK POLICY",
        [
            "Document ID: CMSH-OPD-2026-Q4 | NABH Accredited | ABDM Integrated",
            "Main Desk & Lobby Kiosk Grounding Rules (Zero-Truncation Roster Policy)",
            "Supported Reception Languages: Hindi (hi-IN), Tamil (ta-IN), Telugu (te-IN), Kannada (kn-IN), Marathi (mr-IN), Indian English (en-IN)",
        ],
    ),
    (
        "1. LIVE OPD DOCTOR SCHEDULE & ROOM ASSIGNMENTS",
        [
            "DOC-CARD-01 | Dr. Priya Menon | Cardiology | Room 204 | Fee: Rs. 600 | Slots: 10:30 AM, 11:00 AM, 11:30 AM, 12:00 PM, 04:00 PM, 05:30 PM, 06:30 PM, 07:15 PM, 08:00 PM | Languages: Tamil, English, Hindi",
            "DOC-ORTH-02 | Dr. Rajesh Verma | Orthopedics | Room 108 | Fee: Rs. 500 | Slots: 10:00 AM, 10:30 AM, 11:30 AM, 02:30 PM, 04:30 PM, 05:45 PM, 06:30 PM, 07:15 PM, 08:00 PM | Languages: Hindi, English, Marathi",
            "DOC-ENT-03  | Dr. Arjun Nair | ENT | Room 302 | Fee: Rs. 450 | Slots: 10:15 AM, 11:00 AM, 11:45 AM, 03:00 PM, 05:30 PM, 06:15 PM, 07:00 PM, 07:45 PM, 08:00 PM | Languages: Telugu, Tamil, English",
            "DOC-PEDS-04 | Dr. Meera Joshi | Pediatrics | Room 112 | Fee: Rs. 450 | Slots: 09:30 AM, 10:30 AM, 11:15 AM, 03:30 PM, 05:00 PM, 06:00 PM, 06:45 PM, 07:30 PM, 08:00 PM | Languages: Marathi, Hindi, English",
            "DOC-GEN-05  | Dr. Karthik Rao | General Medicine | Room 101 | Fee: Rs. 350 | Slots: 09:30 AM, 10:00 AM, 10:45 AM, 11:30 AM, 12:15 PM, 04:00 PM, 05:30 PM, 06:15 PM, 07:00 PM, 07:30 PM, 08:00 PM | Languages: Kannada, Telugu, English, Hindi",
            "DOC-DERM-06 | Dr. Ananya Iyer | Dermatology | Room 215 | Fee: Rs. 550 | Slots: 10:30 AM, 11:30 AM, 12:30 PM, 03:00 PM, 05:30 PM, 06:30 PM, 07:15 PM, 08:00 PM | Languages: Tamil, Kannada, English",
            "DOC-NEUR-07 | Dr. Vikram Kulkarni | Neurology | Room 309 | Fee: Rs. 750 | Slots: 11:00 AM, 12:00 PM, 03:30 PM, 04:30 PM, 05:45 PM, 06:30 PM, 07:30 PM, 08:00 PM | Languages: Marathi, Kannada, Hindi, English",
        ],
    ),
    (
        "2. PATIENT VERIFICATION & ABHA / UHID RULES",
        [
            "Rule V1: Every walk-in patient MUST be verified via Mobile Phone (10-digit), UHID (PAT-xxxx), or 14-digit ABHA ID before any doctor slot can be locked.",
            "Rule V2: New walk-in patients must provide Full Name, Age, and 10-digit Mobile Phone to auto-generate a verified PAT-xxxx UHID.",
            "Rule V3: Atomic Zero-Double-Booking: Once an OPD slot (SLT-xxxx) is booked, it is locked transactionally and assigned an APT-xxxx ID and Token (#C-xxx / #O-xxx / #E-xxx / #P-xxx / #G-xxx).",
            "Rule V4: Localized Confirmation: Dispatch WhatsApp/SMS token (MSG-xxxx) in the patient's chosen Indian language with Doctor Name, Time, Token, and Room Number.",
        ],
    ),
    (
        "3. STRICT NON-DIAGNOSTIC & NABH COMPLIANCE GUARDRAILS",
        [
            "Rule S1: ArogyaDesk AI is strictly an operational reception agent. NEVER provide medical diagnosis, prescribe medicines, suggest dosages, or interpret lab reports.",
            "Rule S2: Emergency Escalation: If a patient mentions chest pain, severe breathing trouble, stroke symptoms, heavy bleeding, or unconsciousness, immediately trigger CALL FRONT STAFF / Emergency Triage handoff.",
            "Rule S3: PII / PHI Masking: Mask mobile numbers (98xxx-xx412) and ABHA IDs in all NABH/ABDM audit logs stored in BigQuery.",
        ],
    ),
]


def generate_pdf(output_path: Path) -> Path:
    doc = pymupdf.open()
    page = doc.new_page(width=595, height=842)  # A4 portrait
    y = 44

    for idx, (heading, lines) in enumerate(ROSTER_SECTIONS):
        if idx == 0:
            rect = pymupdf.Rect(36, 28, 559, 98)
            page.draw_rect(rect, color=(0.06, 0.16, 0.26), fill=(0.06, 0.16, 0.26))
            page.insert_text((48, 52), heading, fontsize=12.5, fontname="helv", color=(1, 1, 1))
            sub_y = 69
            for line in lines:
                page.insert_text((48, sub_y), line, fontsize=8.5, fontname="helv", color=(0.82, 0.91, 1))
                sub_y += 12
            y = 118
            continue

        page.insert_text((40, y), heading, fontsize=11, fontname="helv", color=(0.08, 0.24, 0.45))
        y += 6
        page.draw_line((40, y), (555, y), color=(0.75, 0.82, 0.9), width=0.8)
        y += 16

        for line in lines:
            text_rect = pymupdf.Rect(44, y - 10, 555, y + 32)
            page.insert_textbox(text_rect, f"- {line}", fontsize=8.7, fontname="helv", color=(0.12, 0.15, 0.2))
            lines_used = max(1, (len(line) // 95) + 1)
            y += max(18, lines_used * 13 + 5)

        y += 10

    output_path.parent.mkdir(parents=True, exist_ok=True)
    doc.save(str(output_path))
    doc.close()
    return output_path


if __name__ == "__main__":
    target = Path(__file__).resolve().parent / "city_hospital_opd_roster.pdf"
    generated = generate_pdf(target)
    print(f"Generated sample hospital roster PDF: {generated} ({generated.stat().st_size} bytes)")
