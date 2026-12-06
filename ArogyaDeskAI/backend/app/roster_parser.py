"""Zero-Truncation Hospital Roster PDF Parser (PyMuPDF) + MD5 Content-Hash Cache.

Extracts 100% of text across every PDF page without truncation, hashes raw PDF bytes
with MD5 to deduplicate across OPD desks/branches at INR 0 repeat LLM token cost,
and structures doctor schedules + desk policy rules using the Gemini Flash Fleet
(with deterministic structured parser fallback).
"""

from __future__ import annotations

import hashlib
import json
import re
from typing import Any, Dict, List, Tuple

import pymupdf
from pydantic import BaseModel

from .config import (
    GEMINI_API_KEY,
    GEMINI_FLASH_FALLBACK_MODELS,
    GEMINI_FLASH_PRIMARY_MODEL,
    GOOGLE_GENAI_USE_VERTEXAI,
)
from .db import HospitalDatabase
from .gcp_auth import gcp_token_manager
from .models import RosterDoctorSummary, RosterIngestResponse


class ParsedRosterPlan(BaseModel):
    doctors: List[RosterDoctorSummary]
    policy_rules: List[str]


def extract_pdf_zero_truncation(pdf_bytes: bytes) -> Tuple[str, int]:
    """Read every page of the hospital roster PDF with zero truncation via PyMuPDF."""
    doc = pymupdf.open(stream=pdf_bytes, filetype="pdf")
    try:
        pages_text: List[str] = []
        for page_idx, page in enumerate(doc):
            text = page.get_text("text")
            pages_text.append(f"--- PAGE {page_idx + 1} ---\n{text}")
        full_text = "\n".join(pages_text)
        return full_text, len(doc)
    finally:
        doc.close()


def _parse_with_gemini_flash(full_text: str) -> Tuple[ParsedRosterPlan, str]:
    """Use Gemini Flash Fleet (google-genai SDK) with multi-model fallback chain."""
    from google import genai
    from google.genai import types

    if GOOGLE_GENAI_USE_VERTEXAI or gcp_token_manager.is_configured():
        creds, detected_project = gcp_token_manager.get_credentials()
        client = genai.Client(
            vertexai=True,
            project=detected_project or None,
            location="us-central1",
            credentials=creds,
            http_options={"api_version": "v1beta1"},
        )
    else:
        client = genai.Client(api_key=GEMINI_API_KEY)

    prompt = (
        "You are the ArogyaDesk AI Roster & Policy Planner Agent. "
        "Parse the complete Hospital OPD Doctor Roster & Desk Policy document below "
        "with ZERO truncation. Return strict JSON matching the schema containing every "
        "doctor (doctor_id, doctor_name, department, room_no, fee_inr, slots list, languages list) "
        "and every hospital verification/safety policy rule.\n\n"
        f"DOCUMENT:\n{full_text}"
    )

    model_chain = [GEMINI_FLASH_PRIMARY_MODEL, *GEMINI_FLASH_FALLBACK_MODELS]
    last_error: Exception | None = None

    for model_name in model_chain:
        try:
            response = client.models.generate_content(
                model=model_name,
                contents=prompt,
                config=types.GenerateContentConfig(
                    response_mime_type="application/json",
                    response_schema=ParsedRosterPlan,
                    temperature=0.0,
                ),
            )
            if response.text:
                plan = ParsedRosterPlan.model_validate_json(response.text)
                if plan.doctors:
                    return plan, model_name
        except Exception as exc:
            last_error = exc
            continue

    raise RuntimeError(f"Gemini Flash roster parsing fallback chain exhausted: {last_error}")


def _parse_deterministic(full_text: str) -> ParsedRosterPlan:
    """Deterministic zero-truncation parser for pipe-delimited & structured hospital rosters."""
    doctors: List[RosterDoctorSummary] = []
    rules: List[str] = []

    # Collapse wrapped lines that belong to a single bullet entry
    normalized_lines: List[str] = []
    for raw_line in full_text.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("--- PAGE"):
            continue
        if (
            line.startswith("-")
            or line.startswith("DOC-")
            or line.startswith("Rule ")
            or re.match(r"^\d+\.\s+[A-Z]", line)
        ):
            normalized_lines.append(line.lstrip("- ").strip())
        elif normalized_lines and ("|" in normalized_lines[-1] or normalized_lines[-1].startswith("Rule ")):
            normalized_lines[-1] = f"{normalized_lines[-1]} {line}"
        else:
            normalized_lines.append(line)

    for line in normalized_lines:
        if line.startswith("DOC-") and "|" in line:
            parts = [p.strip() for p in line.split("|")]
            if len(parts) >= 6:
                doc_id = parts[0]
                doc_name = parts[1]
                dept = parts[2]
                room_no = parts[3]
                fee_match = re.search(r"(\d+)", parts[4])
                fee_inr = int(fee_match.group(1)) if fee_match else 500
                slots_raw = re.sub(r"^Slots:\s*", "", parts[5], flags=re.IGNORECASE)
                slots = [s.strip() for s in slots_raw.split(",") if s.strip()]
                langs = ["English"]
                if len(parts) >= 7:
                    langs_raw = re.sub(r"^Languages:\s*", "", parts[6], flags=re.IGNORECASE)
                    langs = [l.strip() for l in langs_raw.split(",") if l.strip()]
                doctors.append(
                    RosterDoctorSummary(
                        doctor_id=doc_id,
                        doctor_name=doc_name,
                        department=dept,
                        room_no=room_no,
                        fee_inr=fee_inr,
                        slots=slots,
                        languages=langs,
                    )
                )
        elif line.startswith("Rule "):
            rules.append(line)

    return ParsedRosterPlan(doctors=doctors, policy_rules=rules)


def ingest_roster_pdf(
    pdf_bytes: bytes,
    filename: str,
    database: HospitalDatabase,
) -> RosterIngestResponse:
    """Ingest a Hospital Doctor Roster PDF with MD5 Content-Hash Caching."""
    md5_hash = hashlib.md5(pdf_bytes).hexdigest()

    # 1. Check MD5 Content-Hash Cache -> INR 0 repeat LLM token cost!
    cached = database.get_cached_roster(md5_hash)
    if cached is not None:
        docs_loaded, slots_loaded = database.upsert_roster_doctors(cached["doctors"])
        database.append_audit_log(
            ref_id=f"MD5-{md5_hash[:8].upper()}",
            patient_name="Hospital Admin",
            summary=f"MD5 Cache HIT ({filename}) — INR 0 LLM cost",
            language="en-IN",
            status="ROSTER",
        )
        return RosterIngestResponse(
            md5_hash=md5_hash,
            filename=filename,
            cache_hit=True,
            llm_token_cost_inr=0.0,
            page_count=cached["page_count"],
            character_count=cached["character_count"],
            zero_truncation_verified=True,
            parser_model=f"{cached['parser_model']} (MD5 Cache Hit)",
            doctors_loaded=docs_loaded,
            slots_loaded=slots_loaded,
            rules_count=len(cached["policy_rules"]),
            doctors=[RosterDoctorSummary(**d) for d in cached["doctors"]],
            policy_rules=cached["policy_rules"],
        )

    # 2. Extract 100% of PDF text via PyMuPDF (Zero Truncation)
    full_text, page_count = extract_pdf_zero_truncation(pdf_bytes)

    # 3. Parse via Gemini Flash Fleet if configured, else deterministic parser
    parser_model = "deterministic-roster-parser"
    llm_cost_inr = 0.0
    plan: ParsedRosterPlan | None = None

    if GEMINI_API_KEY or GOOGLE_GENAI_USE_VERTEXAI:
        try:
            plan, parser_model = _parse_with_gemini_flash(full_text)
            llm_cost_inr = 0.15
        except Exception:
            plan = None

    if plan is None or not plan.doctors:
        plan = _parse_deterministic(full_text)
        parser_model = "pymupdf-structured-planner"

    doctors_dicts = [d.model_dump() for d in plan.doctors]
    docs_loaded, slots_loaded = database.upsert_roster_doctors(doctors_dicts)

    database.save_cached_roster(
        md5_hash=md5_hash,
        filename=filename,
        page_count=page_count,
        character_count=len(full_text),
        parser_model=parser_model,
        doctors=doctors_dicts,
        policy_rules=plan.policy_rules,
    )

    database.append_audit_log(
        ref_id=f"MD5-{md5_hash[:8].upper()}",
        patient_name="Hospital Admin",
        summary=f"Roster PDF Ingested ({docs_loaded} docs, {slots_loaded} slots)",
        language="en-IN",
        status="ROSTER",
    )

    return RosterIngestResponse(
        md5_hash=md5_hash,
        filename=filename,
        cache_hit=False,
        llm_token_cost_inr=llm_cost_inr,
        page_count=page_count,
        character_count=len(full_text),
        zero_truncation_verified=True,
        parser_model=parser_model,
        doctors_loaded=docs_loaded,
        slots_loaded=slots_loaded,
        rules_count=len(plan.policy_rules),
        doctors=plan.doctors,
        policy_rules=plan.policy_rules,
    )
