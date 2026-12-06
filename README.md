# Aarogya Desk AI — Vernacular Voice-First Hospital Reception & Operations Platform

> **Build with Google Gemini Hackathon (PS - 04 | Open Innovation: Real-World Voice AI with Google Gemini)**  
> **City Multi-Specialty Hospital** — *Smart Reception. Better Care.*

**Aarogya Desk AI** is a two-portal, voice-first hospital reception platform powered by **Gemini 3.8 Live** on **Google Cloud Vertex AI**. Walk-in patients can **book and cancel OPD doctor appointments naturally by voice** in **6 Regional Indian Languages** (`English`, `தமிழ்`, `हिन्दी`, `తెలుగు`, `ಕನ್ನಡ`, `मराठी` + code-mixed Hinglish/Tanglish/Tenglish/Kanglish) through **Joya**, a 60 FPS audio-reactive lip-synced live AI receptionist avatar — while hospital staff monitor bookings, current-time-aware doctor slot occupancies, waiting queues, and privacy-safe patient records on a dedicated operations-only **Admin Portal** synchronized instantaneously via Server-Sent Events (SSE).

---

## Product Use Case

### The Real-World OPD Reception Challenge
Multi-specialty hospital lobbies across India face long patient registration queues, regional language barriers, overwhelmed front-desk staff during peak OPD hours, concurrent slot double-bookings, and unconfirmed appointment notifications.

### Two-Portal Solution
Aarogya Desk AI separates patient interaction from hospital administration while sharing one authoritative transactional HMIS backend:

#### 1. Patient Portal — Voice-First Reception (Zero Booking Forms)
- **Mobile & Name Login**: Patients sign in with their 10-digit Indian mobile number and full name to verify or auto-register their HMIS UHID (`PAT-xxxx`) and ABHA record.
- **6-Language Indian Selection**: Patients select their preferred language (`English`, `தமிழ்`, `हिन्दी`, `తెలుగు`, `ಕನ್ನಡ`, `मराठी`) before entering live reception and can switch languages live mid-conversation.
- **Joya — Live Audio-Reactive AI Receptionist Avatar**:
  - Immediately greets the logged-in patient aloud by name upon activating voice (e.g., *"Vanakkam Prabhakaran!"*).
  - Full-duplex 16kHz Int16 PCM voice capture with crowded-lobby RMS noise gating, instant `<12ms` barge-in cutoff, and **60 FPS real-time lip-sync** driven directly by Gemini 3.8 Live's 24kHz audio output.
  - Paired side-by-side with a dedicated, independently scrollable **Live Conversation Transcript** and text fallback composer.
- **Live Voice Booking & Live Voice Cancellation**:
  - **Voice Booking**: Joya queries upcoming non-past open slots (adhering strictly to the current local hospital clock with evening OPD coverage through `08:00 PM`), reads back Doctor, Department, Date, Time, Room, and Fee, obtains verbal confirmation, and atomically locks the slot (`APT-xxxx` + OPD Queue Token `#C-xxx`).
  - **Voice Cancellation**: Patients can cancel existing appointments naturally by voice — Joya looks up active bookings (`get_patient_appointments`), reads back details for verbal confirmation, atomically cancels the booking (`cancel_doctor_appointment`), and releases the slot back to **Green (`OPEN`)** across both portals.
- **Centered Confirmation Dialogs & Truthful Meta WhatsApp Status**:
  - Displays a centered **Appointment Confirmed** or **Appointment Cancelled** modal dialog with OPD Queue Token, consultation room, fee, and **truthful Meta WhatsApp Business Cloud API delivery status** (only showing confirmed delivery when Meta accepts/delivers).
- **Clinical Safety Guardrails**:
  - Strictly non-diagnostic (refuses diagnoses, prescriptions, and dosages while offering OPD booking).
  - Escalates emergency symptoms (chest pain, breathing trouble, heavy bleeding, unconsciousness) immediately to Front Staff / Emergency Triage.

#### 2. Admin Portal — Hospital Operations Only (Zero Voice Clutter)
- **Operations-Only Workspace**: No Gemini Live, microphone, waveform, transcript, or patient-chat elements anywhere in the Admin Portal.
- **Real-Time KPI Dashboard**: Live metrics for **Total Bookings Today**, **Available / Fully Booked Doctors**, **Slots Occupied (`%` ring)**, and **Patients Waiting**, alongside **Today's Booked Appointments**, **Doctor Availability**, and **Waiting Queue**.
- **Doctors Slot Occupancies**: Chronological live slot grid up to `08:00 PM` displaying **Green (`OPEN`)**, **Red (`BOOKED` with token)**, and **Grey (`PAST`)** slots automatically synced via SSE as wall-clock time advances.
- **Waiting Queue Management**: Live token progression (`Waiting` → `Called` → `In consultation` → `Completed`).
- **Privacy-Safe Patient Records**: Verified HMIS directory with PII-masked phone numbers (`98xxx-xx412`) and ABHA IDs (`xx-xxxx-xxxx-9042`).

---

## Application Screenshots

### 1. Role-Separated Login Portal (Patient & Admin)
Centered frosted-glass mobile & name sign-in over a sunlit modern hospital atrium backdrop.

![Login Portal](ArogyaDeskAI/docs/screenshots/01-login-portal.png)

### 2. 6-Language Indian Selection Screen
Patients choose their preferred language (`English`, `தமிழ்`, `हिन्दी`, `తెలుగు`, `ಕನ್ನಡ`, `मराठी`) immediately after HMIS verification.

![Language Selection](ArogyaDeskAI/docs/screenshots/02-language-selection.png)

### 3. Patient Voice Reception — Joya Live Avatar & Scrollable Transcript
Joya's 60 FPS audio-reactive lip-synced live avatar on the left paired side-by-side with an independently scrollable live conversation transcript and text fallback on the right.

![Patient Voice Reception with Joya Live Avatar](ArogyaDeskAI/docs/screenshots/03-patient-voice-portal.png)

### 4. Centered Appointment Confirmed Modal Dialog
Displays the atomically locked Appointment ID, OPD Queue Token, Doctor, Department, Date/Time, Consultation Room, Fee, and truthful Meta WhatsApp Business Cloud API delivery status.

![Appointment Confirmed Modal Dialog](ArogyaDeskAI/docs/screenshots/04-appointment-confirmed.png)

### 5. Admin Portal — Hospital Reception Operations Dashboard
Operations-only admin dashboard with 4 live KPI cards, Today's Booked Appointments, Doctor Availability, and Waiting Queue synchronized instantaneously via SSE.

![Admin Operations Dashboard](ArogyaDeskAI/docs/screenshots/05-admin-dashboard.png)

### 6. Admin Portal — Doctors Slot Occupancies
Real-time current-time-aware doctor slot grid till `08:00 PM` displaying **Green (`OPEN`)**, **Red (`BOOKED` with token)**, and **Grey (`PAST`)** slots.

![Admin Doctors Slot Occupancies](ArogyaDeskAI/docs/screenshots/06-admin-doctors-slots.png)

---

## System Architecture

```mermaid
flowchart LR
    subgraph Portals["React 18 + Vite 6 + TypeScript SPA (:5173)"]
        P["Patient Portal\n(Joya Live Avatar + 16kHz/24kHz PCM + Scrollable Transcript)"]
        A["Admin Portal\n(Dashboard, Appointments, Slot Occupancies, Waiting Queue, Patients)"]
    end

    subgraph Backend["FastAPI Receptionist Engine — Python 3.13 (:8000)"]
        WS["Gemini 3.8 Live Bridge\n(/api/live/ws)"]
        API["REST API & 7 Verified Tools\n(Book, Cancel, Verify, Queue, Roster)"]
        SSE["Real-Time Event Bus\n(GET /api/events/stream)"]
        DB[("Atomic SQLite HMIS\nBEGIN IMMEDIATE + UNIQUE(slot_id)")]
        WA["Official Meta WhatsApp\nCloud API v21.0 + Webhooks"]
    end

    subgraph Security["Node.js 20 SSRF-Hardened Proxy (:5001)"]
        PX["Vertex AI Allow-List + URI Exfil Block\n+ OAuth2 Token Manager"]
    end

    subgraph Cloud["Google Cloud & Messaging"]
        VTX["Vertex AI v1beta1\n(gemini-3.8-live + Gemini Flash Fleet)"]
        META["Meta Graph API v21.0\n(WhatsApp Delivery & Receipts)"]
    end

    P <-->|Full-Duplex PCM + Tool Calls| WS
    P <-->|REST + SSE| API
    A <-->|REST + Real-Time SSE| SSE
    WS <--> VTX
    API <--> DB
    DB -->|Post-Commit Broadcast| SSE
    API --> WA <--> META
    P -.->|Hardened Proxy Path| PX -.-> VTX
```

---

## Technology Stack

| Layer | Technologies Used | Role in Aarogya Desk AI |
| :--- | :--- | :--- |
| **Real-Time Voice AI** | **Google Gemini 3.8 Live** (`gemini-3.8-live`) via `google-genai` SDK on **Vertex AI (`v1beta1`, `us-central1`)** | Bidirectional low-latency multilingual voice conversation, automatic personalized greeting on voice activation, live input/output transcription, mid-session language switching, and async non-blocking function calling |
| **NLU & Roster Grounding** | **Gemini Flash Fleet** (`gemini-3.5-flash-lite` → `gemini-4-hydrogen` → `gemini-3.1-flash-lite`) + deterministic multilingual fallback | Structured booking & cancellation intent extraction and zero-truncation hospital roster PDF parsing (`PyMuPDF` + MD5 content-hash deduplication cache) |
| **Frontend & Live Audio** | **React 18**, **TypeScript**, **Vite 6**, **Lucide Icons**, **Web Audio API** | Role-separated two-portal SPA, continuous 16kHz Int16 PCM capture (100ms / 3200-byte frames), RMS noise gate with 280ms hangover, `<12ms` barge-in cutoff, 24kHz PCM playback `AnalyserNode`, and 60 FPS lip-synced **Joya Live Avatar** |
| **Backend API & Real-Time Sync** | **FastAPI**, **Uvicorn**, **Pydantic v2**, **Server-Sent Events (SSE)** | Deterministic verification, booking, cancellation, and queue state machine with thread-safe post-commit SSE broadcasting (`/api/events/stream`) |
| **Database & Concurrency** | **SQLite (WAL Mode)** with `BEGIN IMMEDIATE` + `UNIQUE(slot_id)` (optional BigQuery / Firestore hooks) | Zero-double-booking atomic slot locking (`SLOT_UNAVAILABLE` conflict handling), atomic slot release on cancellation, current-time-aware slot decoration (`AVAILABLE` / `LOCKED` / `PAST`), and PII-masked NABH/ABDM audit log |
| **Messaging** | **Official Meta WhatsApp Business Cloud API (`v21.0`)**, `httpx`, HMAC-SHA256 webhooks | Localized 6-language appointment confirmation & cancellation messages, retries with backoff, utility template fallback, and verified delivery receipt webhooks |
| **Enterprise Security Proxy** | **Node.js 20**, `ws`, OAuth2 token caching | SSRF-hardened Vertex AI WebSocket proxy enforcing Google host allow-listing, URI exfiltration blocking (`gs://`, `bigquery://`, metadata IPs), and per-IP sliding-window rate limiting |
| **Container & Cloud Deployment** | **Docker** (multi-stage build), **Nginx** (SSE buffering disabled + WS upgrade), **Google Cloud Build & Cloud Run** | Single-container deployment bundling React SPA + FastAPI + Node Proxy behind Nginx on `:8080` |

---

## Verified Gemini 3.8 Live Hospital Tools

| Tool | Hospital System | Action & Verified Output |
| :--- | :--- | :--- |
| `verify_patient_record()` | HMIS Patient Registry | Verifies returning patient or registers new `PAT-xxxx` + ABHA match |
| `check_doctor_availability()` | Live Doctor Roster DB | Queries upcoming non-past open OPD slots (`SLT-xxxx`, up to `08:00 PM`) |
| `book_doctor_appointment()` | Atomic Appointment DB | Atomically locks slot (`APT-xxxx`, Token `#C-xxx`, Room No) + SSE + WhatsApp |
| `get_patient_appointments()` | HMIS Appointments DB | Lists active bookings for the verified patient before cancellation |
| `cancel_doctor_appointment()` | Atomic Appointment DB | Atomically cancels booking, releases slot back to **Green (`OPEN`)**, logs audit + SSE + WhatsApp notice |
| `send_appointment_confirmation()` | Meta WhatsApp Cloud API | Dispatches idempotent localized regional WhatsApp token (`MSG-xxxx`) |
| `log_reception_audit()` | NABH / BigQuery Audit Log | Writes PII-masked immutable audit row (`AUD-xxxx`) |

---

## Project Structure

```text
BuildWithGemini/
├── README.md
└── ArogyaDeskAI/
    ├── backend/                    # FastAPI Receptionist Engine + Gemini 3.8 Live + Atomic SQLite HMIS
    │   ├── app/
    │   │   ├── main.py             # REST API, SSE stream (/api/events/stream), Meta webhooks, /api/live/ws
    │   │   ├── gemini_service.py   # Gemini 3.8 Live bridge + 7 non-blocking tools + multilingual NLU
    │   │   ├── db.py               # Atomic SQLite locking, evening slots till 8 PM, current-time logic
    │   │   ├── tools.py            # Deterministic verification, booking, cancellation & WhatsApp tools
    │   │   ├── events.py           # Thread-safe asyncio SSE broadcaster
    │   │   ├── whatsapp_service.py # Official Meta WhatsApp Business Cloud API v21.0 gateway
    │   │   ├── guardrails.py       # Non-diagnostic refusal, emergency triage escalation, PII masking
    │   │   └── gcp_auth.py         # Vertex AI OAuth2 token manager
    │   └── tests/test_arogyadesk.py
    ├── docs/screenshots/           # Live Retina application screenshots embedded in README.md
    ├── frontend/                   # React 18 + Vite 6 + TypeScript Two-Portal SPA
    │   ├── public/images/          # Local modern hospital architectural background photography
    │   └── src/
    │       ├── audio/              # 16kHz/24kHz full-duplex PCM engine + RMS noise gate + output analyser
    │       └── components/         # LoginPortal, LanguageSelectScreen, PatientPortal, JoyaLiveAvatar,
    │                               # AdminPortal, DoctorSlotGrid
    ├── proxy/                      # Node.js 20 SSRF-Hardened Vertex Proxy (:5001)
    ├── nginx/nginx.conf            # Cloud Run reverse proxy (SSE + WebSocket + SPA)
    ├── docker/entrypoint.sh        # Multi-process container launcher
    ├── Dockerfile                  # Multi-stage production container (:8080)
    ├── cloudbuild.yaml             # Google Cloud Build -> Cloud Run CI/CD
    ├── .env.example                # Safe environment variable template
    └── start_local.sh              # One-command local startup script
```

---

## Quick Start (Local Development)

### 1. Configure Environment
```bash
cd ArogyaDeskAI
cp .env.example .env
# Add your Vertex AI / Gemini credentials and Meta WhatsApp Cloud API credentials in .env
```

### 2. Install Dependencies
```bash
python3 -m pip install -r backend/requirements.txt
(cd proxy && npm install)
(cd frontend && npm install)
```

### 3. Run All 3 Services Together
```bash
chmod +x start_local.sh
./start_local.sh
```
Open **http://localhost:5173** in your browser.

---

## Automated Tests

```bash
# Backend tests (11 tests: mobile login, PyMuPDF + MD5 cache, state machine gate, atomic booking
# & SLOT_UNAVAILABLE conflict, voice/tool cancellation + slot release, past-slot enforcement,
# evening slots till 8 PM, clinical guardrails, Meta webhook HMAC-SHA256)
pytest -v ArogyaDeskAI/backend/tests/test_arogyadesk.py

# Node.js Proxy security tests (4 tests: SSRF host allow-list, URI exfil block, rate limit, OAuth2 cache)
node --test ArogyaDeskAI/proxy/test/security.test.js

# Frontend TypeScript + Vite production build
npm --prefix ArogyaDeskAI/frontend run build
```

---

## Google Cloud Run Deployment

```bash
cd ArogyaDeskAI
gcloud builds submit --config cloudbuild.yaml .
```
