"""Strict Non-Diagnostic Guardrails, Emergency Escalation & PII/PHI Masking."""

from __future__ import annotations

import re
from typing import Dict, Tuple


# Emergency symptom patterns -> immediate HITL front-desk / ER handoff
EMERGENCY_PATTERNS = [
    r"\bchest\s+pain\b",
    r"\bheart\s+attack\b",
    r"\bcan'?t\s+breathe\b",
    r"\bbreathing\s+(difficulty|trouble|problem)\b",
    r"\bunconscious\b",
    r"\bfainted\b",
    r"\bsevere\s+bleeding\b",
    r"\bstroke\b",
    r"\bseizure\b",
    r"\bemergency\b",
    r"\bnenju\s+vali\b",        # Tamil: chest pain
    r"\bseene\s+mein\s+dard\b", # Hindi: chest pain
    r"\bsaans\s+nahi\b",        # Hindi: can't breathe
    r"\bmoochu\s+thinaral\b",   # Tamil: breathing difficulty
]

# Non-diagnostic medical advice patterns -> refuse diagnosis, offer doctor booking
DIAGNOSTIC_PATTERNS = [
    r"\bprescribe\b",
    r"\bprescription\b",
    r"\bwhich\s+(medicine|tablet|drug|pill|antibiotic)\b",
    r"\bwhat\s+(medicine|tablet|drug|dosage|dose)\b",
    r"\bdosage\b",
    r"\bdiagnos(e|is)\b",
    r"\bdo\s+i\s+have\s+(cancer|diabetes|dengue|malaria|typhoid|covid|infection)\b",
    r"\bcan\s+i\s+take\s+(paracetamol|dolo|azithromycin|ibuprofen|metformin|aspirin)\b",
    r"\binterpret\s+(my\s+)?(lab|blood|ecg|xray|scan|report)\b",
    r"\btablet\s+sollunga\b",   # Tamil: tell me a tablet
    r"\bmarundhu\s+sollunga\b", # Tamil: suggest medicine
    r"\bdawai\s+batao\b",       # Hindi: suggest medicine
    r"\bgoli\s+batao\b",        # Hindi: suggest pill
]

PHONE_RE = re.compile(r"(?<!\d)(?:\+91[\s-]?)?([6-9]\d{9})(?!\d)")
ABHA_RE = re.compile(r"(?<!\d)(\d{2}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4})(?!\d)")


LOCALIZED_GUARDRAIL_RESPONSES: Dict[str, Dict[str, str]] = {
    "hi-IN": {
        "emergency": "Yeh emergency lag rahi hai! Main abhi Reception Front Staff aur Emergency Triage ko alert kar rahi hoon — kripya turant desk par aayein ya staff ki madad lein.",
        "diagnostic": "Maaf kijiye, main ArogyaDesk AI Receptionist hoon aur medical diagnosis ya dawai ki salah nahi de sakti. Main aapke liye General Medicine ya specialist doctor ka appointment turant book kar sakti hoon, ya aapko reception staff se jod sakti hoon.",
    },
    "ta-IN": {
        "emergency": "Idhu avasara maruthuva nilai pola therigiradhu! Naan udane Reception Front Staff matrum Emergency Triage-kku alert anuppitten — thayavu seidhu udanadiyaga staff-ai anugungal.",
        "diagnostic": "Mannikkavum, naan ArogyaDesk AI Receptionist — maruthuva alosanai alladhu marundhu parindhurai seyya mudiyadhu. Aanal ungalukku doctor appointment udane book panni thara mudiyum alladhu front staff-ai azhaikka mudiyum.",
    },
    "te-IN": {
        "emergency": "Idi emergency laa kanipistondi! Nenu ventane Reception Front Staff mariyu Emergency Triage ki alert pampinchanu — dayachesi ventane desk daggara staff ni kalavandi.",
        "diagnostic": "Kshaminchandi, nenu ArogyaDesk AI Receptionist ni — medical diagnosis leda mandulu suggest cheyalenu. Kaani mee kosam doctor appointment ventane book cheyagalanu.",
    },
    "kn-IN": {
        "emergency": "Idu turtu paristhiti endu kanisuttide! Naanu takshana Reception Front Staff mattu Emergency Triage ge alert kalisiddene — dayavittu takshana staff sahaya padeyiri.",
        "diagnostic": "Kshamisi, naanu ArogyaDesk AI Receptionist — vaidyakiiya salahhe athava aushadhi soochisalu saadhyavilla. Aadare nimage doctor appointment takshana book maadabahudu.",
    },
    "mr-IN": {
        "emergency": "Hi emergency vatate! Mi lagech Reception Front Staff ani Emergency Triage la alert pathavla ahe — krupaya tatkal staff chi madat ghya.",
        "diagnostic": "Kshama kara, mi ArogyaDesk AI Receptionist ahe — medical diagnosis kinva aushadh suchavu shakat nahi. Pan mi tumchyasathi doctor appointment lagech book karu shakte.",
    },
    "en-IN": {
        "emergency": "This sounds like an urgent medical emergency! I am immediately alerting our Front Reception Staff and Emergency Triage team — please proceed directly to the priority desk.",
        "diagnostic": "I am ArogyaDesk AI, an operational hospital receptionist, so I cannot provide medical diagnoses, prescriptions, or medication advice. I can immediately book an OPD appointment with a doctor or connect you to our front-desk staff.",
    },
}


def mask_phone(phone: str) -> str:
    """Mask 10-digit Indian mobile number as 98xxx-xx412."""
    digits = re.sub(r"\D", "", phone or "")
    if len(digits) >= 10:
        d = digits[-10:]
        return f"{d[:2]}xxx-xx{d[-3:]}"
    if len(digits) >= 5:
        return f"{digits[:2]}xxx-xx{digits[-2:]}"
    return "98xxx-xx000"


def mask_abha(abha: str) -> str:
    """Mask 14-digit ABHA ID preserving only last 4 digits."""
    digits = re.sub(r"\D", "", abha or "")
    if len(digits) >= 4:
        return f"xx-xxxx-xxxx-{digits[-4:]}"
    return "xx-xxxx-xxxx-0000"


def mask_pii_in_text(text: str) -> str:
    """Mask raw mobile numbers and ABHA IDs in transcripts and NABH audit logs."""
    if not text:
        return ""
    masked = PHONE_RE.sub(lambda m: mask_phone(m.group(1)), text)
    masked = ABHA_RE.sub(lambda m: mask_abha(m.group(1)), masked)
    return masked


def evaluate_safety_guardrail(utterance: str, language: str = "en-IN") -> Tuple[str, str]:
    """Check utterance against non-diagnostic and emergency escalation policies.

    Returns:
        (status, message) where status is one of: "PASS", "EMERGENCY", "NON_DIAGNOSTIC".
    """
    lowered = utterance.lower()
    lang_pack = LOCALIZED_GUARDRAIL_RESPONSES.get(language, LOCALIZED_GUARDRAIL_RESPONSES["en-IN"])

    for pattern in EMERGENCY_PATTERNS:
        if re.search(pattern, lowered):
            return "EMERGENCY", lang_pack["emergency"]

    for pattern in DIAGNOSTIC_PATTERNS:
        if re.search(pattern, lowered):
            return "NON_DIAGNOSTIC", lang_pack["diagnostic"]

    return "PASS", ""
