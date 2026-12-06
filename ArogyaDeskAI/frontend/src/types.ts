export type LanguageCode = 'hi-IN' | 'ta-IN' | 'te-IN' | 'kn-IN' | 'mr-IN' | 'en-IN';

export type PortalRole = 'patient' | 'admin';

export type QueueStatus = 'Waiting' | 'Called' | 'In consultation' | 'Completed';

export interface LanguageMeta {
  code: LanguageCode;
  label: string;
  native_label: string;
  short: string;
  code_mix: string;
  voice_name: string;
  greeting: string;
}

export interface PatientRecord {
  patient_id: string;
  full_name: string;
  age: number;
  gender: string;
  phone_masked: string;
  abha_id_masked: string;
  abha_verified: boolean;
  is_returning: boolean;
  preferred_language: LanguageCode;
}

export interface DoctorSlot {
  slot_id: string;
  doctor_id: string;
  doctor_name: string;
  department: string;
  room_no: string;
  fee_inr: number;
  slot_time: string;
  slot_date: string;
  status: 'AVAILABLE' | 'LOCKED' | 'PAST';
  is_past?: boolean;
  booked_by_patient_id?: string | null;
  appointment_id?: string | null;
  token_number?: string | null;
}

export interface DoctorWithSlots {
  doctor_id: string;
  doctor_name: string;
  department: string;
  room_no: string;
  fee_inr: number;
  languages: string[];
  slots: DoctorSlot[];
}

export interface AppointmentConfirmation {
  appointment_id: string;
  token_number: string;
  patient_id: string;
  patient_name: string;
  patient_age: number;
  phone_masked: string;
  abha_verified: boolean;
  is_returning: boolean;
  slot_id: string;
  doctor_name: string;
  department: string;
  slot_time: string;
  slot_date: string;
  room_no: string;
  fee_inr: number;
  language: LanguageCode;
  booked_at: string;
  queue_status?: QueueStatus;
}

export interface WhatsAppDispatch {
  message_id: string;
  appointment_id: string;
  patient_id: string;
  channel: 'WhatsApp' | 'SMS';
  language: LanguageCode;
  recipient_masked: string;
  localized_message: string;
  dispatched_at: string;
  provider?: string;
  delivery_status?: string;
  provider_message_id?: string | null;
  wa_me_url?: string | null;
  error?: string | null;
}

export interface ActionExecutionRecord {
  tool_name: string;
  ref_id: string;
  status: 'OK' | 'BLOCKED' | 'ESCALATED';
  summary: string;
  badge_color: 'blue' | 'green' | 'teal' | 'amber' | 'purple' | 'red';
  payload?: Record<string, unknown>;
}

export interface CancelledAppointment {
  appointment_id: string;
  token_number: string;
  patient_id: string;
  patient_name: string;
  slot_id: string;
  doctor_name: string;
  department: string;
  slot_time: string;
  slot_date: string;
  room_no: string;
  language: LanguageCode;
  cancelled_at: string;
  reason?: string | null;
  whatsapp_delivery_status?: string | null;
  whatsapp_recipient_masked?: string | null;
  whatsapp_error?: string | null;
}

export interface SessionState {
  session_id: string;
  language: LanguageCode;
  stage: 'GREETING' | 'PATIENT_VERIFIED' | 'SLOTS_CHECKED' | 'BOOKED' | 'CANCELLED' | 'STAFF_HANDOFF';
  verified_patient: PatientRecord | null;
  checked_slot: DoctorSlot | null;
  booked_appointment: AppointmentConfirmation | null;
  cancelled_appointment?: CancelledAppointment | null;
  whatsapp_dispatch: WhatsAppDispatch | null;
  actions: ActionExecutionRecord[];
  staff_handoff_reason?: string | null;
  guardrail_triggered: boolean;
}

export interface ReceptionTurnResponse {
  session_id: string;
  language: LanguageCode;
  patient_transcript_masked: string;
  joya_reply: string;
  intent: string;
  guardrail_blocked: boolean;
  staff_handoff: boolean;
  model_used: string;
  latency_ms: number;
  session_state: SessionState;
  executed_actions: ActionExecutionRecord[];
}

export interface LanguageBreakdownItem {
  key: string;
  label: string;
  count: number;
  percent: number;
  color: string;
}

export interface AuditLogEntry {
  audit_id: string;
  timestamp_display: string;
  created_at: string;
  ref_id: string;
  patient_name: string;
  summary: string;
  language: string;
  status: 'BOOKED' | 'VERIFIED' | 'WHATSAPP' | 'HANDOFF' | 'GUARDRAIL' | 'ROSTER';
  pii_masked: boolean;
  bigquery_synced: boolean;
}

export interface OpsDigest {
  auto_booked_percent: number;
  patients_verified: number;
  doctor_slots_booked: number;
  whatsapp_tokens_sent: number;
  staff_handoffs: number;
  avg_booking_seconds: number;
  cost_per_booking_inr: number;
  languages_breakdown: LanguageBreakdownItem[];
  audit_log: AuditLogEntry[];
}

export interface DemoScenario {
  id: string;
  label: string;
  language: LanguageCode;
  utterance: string;
  description: string;
}

export interface RosterIngestResponse {
  md5_hash: string;
  filename: string;
  cache_hit: boolean;
  llm_token_cost_inr: number;
  page_count: number;
  character_count: number;
  zero_truncation_verified: boolean;
  parser_model: string;
  doctors_loaded: number;
  slots_loaded: number;
  rules_count: number;
  doctors: Array<{
    doctor_id: string;
    doctor_name: string;
    department: string;
    room_no: string;
    fee_inr: number;
    slots: string[];
    languages: string[];
  }>;
  policy_rules: string[];
}

export interface TvQueueItem {
  appointment_id: string;
  token_number: string;
  patient_name: string;
  patient_id?: string;
  doctor_name: string;
  department: string;
  room_no: string;
  slot_time: string;
  language: string;
  queue_status?: QueueStatus;
  booked_at: string;
}

export interface KioskConfig {
  hospital_name: string;
  desk_name: string;
  opd_wing: string;
  languages: Record<LanguageCode, LanguageMeta>;
  gemini_live_model: string;
  live_api_configured: boolean;
  demo_scenarios: DemoScenario[];
  unit_economics: {
    cost_per_booking_inr: number;
    cost_per_booking_usd: number;
    audio_first_cost_inr: number;
    monthly_saas_price_inr: number;
    clinic_3k_cogs_inr: number;
    hospital_30k_cogs_inr: number;
    gross_margin_range: string;
    reception_cost_savings: string;
    breakdown: Array<{
      component: string;
      basis: string;
      per_booking_inr: number;
      per_booking_usd: number;
    }>;
  };
}

export interface PatientLoginResponse {
  authenticated: boolean;
  role: 'patient';
  demo_no_otp: boolean;
  is_returning: boolean;
  session_id: string;
  patient: PatientRecord;
  session_state: SessionState;
}

export interface AdminLoginResponse {
  authenticated: boolean;
  role: 'admin';
  demo_no_otp: boolean;
  staff_name: string;
  staff_role: string;
  phone_masked: string;
}

export interface AdminAppointmentItem {
  appointment_id: string;
  token_number: string;
  patient_id: string;
  patient_name: string;
  phone_masked: string;
  slot_id: string;
  doctor_id: string;
  doctor_name: string;
  department: string;
  room_no: string;
  slot_time: string;
  slot_date: string;
  fee_inr: number;
  language: string;
  queue_status: QueueStatus;
  whatsapp_msg_id?: string | null;
  whatsapp_delivery_status?: string | null;
  booked_at: string;
}

export interface AdminDoctorAvailability extends DoctorWithSlots {
  total_slots: number;
  booked_slots: number;
  past_slots?: number;
  remaining_slots: number;
  is_fully_booked: boolean;
}

export interface AdminOverviewResponse {
  kpis: {
    total_bookings_today: number;
    available_doctors: number;
    total_doctors: number;
    fully_booked_doctors: number;
    slots_occupied: number;
    slots_available: number;
    slots_past?: number;
    total_slots: number;
    occupancy_percent: number;
    patients_waiting: number;
  };
  today_appointments: AdminAppointmentItem[];
  doctor_availability: AdminDoctorAvailability[];
  waiting_queue: AdminAppointmentItem[];
}

export interface AdminPatientRecord {
  patient_id: string;
  full_name: string;
  age: number;
  gender: string;
  phone_masked: string;
  abha_id_masked: string;
  abha_verified: boolean;
  preferred_language: LanguageCode;
  appointments_count: number;
  created_at: string;
}

export interface HealthStatus {
  status: string;
  service: string;
  hospital: string;
  desk: string;
  wing: string;
  gemini_live_model: string;
  live_api_configured: boolean;
  vertex_ai_mode: boolean;
  gcp_auth?: {
    configured?: boolean;
    project_id?: string;
    token_ready?: boolean;
  };
  whatsapp_gateway?: {
    provider?: string;
    mode?: string;
    configured?: boolean;
    graph_version?: string;
    use_template_first?: boolean;
    template_name?: string;
    demo_recipient_masked?: string;
    webhook_verify_configured?: boolean;
    webhook_signature_enforced?: boolean;
  };
}
