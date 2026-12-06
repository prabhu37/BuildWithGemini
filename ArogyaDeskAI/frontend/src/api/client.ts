import type {
  AdminLoginResponse,
  AdminOverviewResponse,
  AdminPatientRecord,
  DoctorWithSlots,
  HealthStatus,
  KioskConfig,
  LanguageCode,
  OpsDigest,
  PatientLoginResponse,
  QueueStatus,
  ReceptionTurnResponse,
  RosterIngestResponse,
  SessionState,
  TvQueueItem,
  WhatsAppDispatch,
} from '../types';

const API_BASE = '';

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers || {}),
    },
    ...init,
  });
  if (!res.ok) {
    let detail = await res.text();
    try {
      const parsed = JSON.parse(detail);
      if (parsed?.detail) detail = String(parsed.detail);
    } catch {
      // keep raw text
    }
    throw new Error(detail || `API ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export const api = {
  getHealth: () => requestJson<HealthStatus>('/api/health'),

  getConfig: () => requestJson<KioskConfig>('/api/config'),

  patientLogin: (payload: {
    mobile_number: string;
    full_name?: string;
    age?: number;
    language?: LanguageCode;
    session_id?: string;
  }) =>
    requestJson<PatientLoginResponse>('/api/auth/patient-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  adminLogin: (payload: { mobile_number: string; staff_name?: string }) =>
    requestJson<AdminLoginResponse>('/api/auth/admin-login', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  resetSession: (sessionId: string, language: LanguageCode, preservePatient = true) =>
    requestJson<{ reset: boolean; session_state: SessionState }>(
      `/api/session/${encodeURIComponent(sessionId)}/reset?language=${encodeURIComponent(
        language
      )}&preserve_patient=${preservePatient ? 'true' : 'false'}`,
      { method: 'POST' }
    ),

  getAdminOverview: () => requestJson<AdminOverviewResponse>('/api/admin/overview'),

  updateQueueStatus: (appointmentId: string, queueStatus: QueueStatus) =>
    requestJson<{ updated: boolean }>(`/api/admin/queue/${encodeURIComponent(appointmentId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ queue_status: queueStatus }),
    }),

  getAdminPatients: () =>
    requestJson<{ count: number; patients: AdminPatientRecord[] }>('/api/admin/patients'),

  getOpsDigest: () => requestJson<OpsDigest>('/api/ops/digest'),

  getDoctors: () =>
    requestJson<{
      doctors: DoctorWithSlots[];
      cache_entries: Array<{
        md5_hash: string;
        filename: string;
        page_count: number;
        character_count: number;
        parser_model: string;
        ingested_at: string;
        hit_count: number;
      }>;
    }>('/api/roster/doctors'),

  sendReceptionTurn: (payload: {
    session_id: string;
    utterance: string;
    language: LanguageCode;
    reset_session?: boolean;
  }) =>
    requestJson<ReceptionTurnResponse>('/api/agent/turn', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  triggerStaffHandoff: (payload: {
    session_id: string;
    reason: string;
    language: LanguageCode;
    urgent?: boolean;
  }) =>
    requestJson<{ escalated: boolean; ops_digest: OpsDigest }>('/api/handoff', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  ingestSampleRoster: () =>
    requestJson<RosterIngestResponse>('/api/roster/ingest-sample', {
      method: 'POST',
    }),

  uploadRosterPdf: async (file: File): Promise<RosterIngestResponse> => {
    const form = new FormData();
    form.append('file', file);
    const res = await fetch(`${API_BASE}/api/roster/ingest`, {
      method: 'POST',
      body: form,
    });
    if (!res.ok) {
      throw new Error(`PDF upload failed (${res.status}): ${await res.text()}`);
    }
    return res.json() as Promise<RosterIngestResponse>;
  },

  resetDemoSlots: () =>
    requestJson<{ reset: boolean; message: string }>('/api/demo/reset-slots', {
      method: 'POST',
    }),

  sendWhatsAppConfirmation: (payload: {
    session_id: string;
    appointment_id: string;
    language: LanguageCode;
    phone_override?: string;
  }) =>
    requestJson<{
      sent: boolean;
      dispatched?: boolean;
      dispatch?: WhatsAppDispatch;
      error?: string;
    }>('/api/tools/send-confirmation', {
      method: 'POST',
      body: JSON.stringify({ ...payload, channel: 'WhatsApp' }),
    }),

  getTvQueue: () =>
    requestJson<{ hospital: string; wing: string; tokens: TvQueueItem[] }>('/api/queue/tv'),

  buildLiveWsUrl: (
    sessionId: string,
    language: LanguageCode,
    greet = true,
    patientName?: string
  ): string => {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const params = new URLSearchParams({
      session_id: sessionId,
      language,
      greet: greet ? 'true' : 'false',
    });
    if (patientName) {
      params.set('patient_name', patientName);
    }
    return `${proto}//${window.location.host}/api/live/ws?${params.toString()}`;
  },

  subscribeRealtimeEvents: (
    onEvent: (eventType: string, payload: unknown) => void,
    onStatusChange?: (connected: boolean) => void
  ): (() => void) => {
    const es = new EventSource(`${API_BASE}/api/events/stream`);
    const eventTypes = [
      'connected',
      'slot_booked',
      'slot_cancelled',
      'slots_reset',
      'queue_updated',
      'roster_updated',
      'whatsapp_updated',
      'patient_verified',
      'staff_handoff',
    ];

    es.onopen = () => onStatusChange?.(true);
    es.onerror = () => onStatusChange?.(false);

    const listeners = eventTypes.map((type) => {
      const handler = (ev: MessageEvent) => {
        if (type === 'connected') {
          onStatusChange?.(true);
          return;
        }
        try {
          onEvent(type, JSON.parse(ev.data));
        } catch {
          onEvent(type, ev.data);
        }
      };
      es.addEventListener(type, handler as EventListener);
      return { type, handler };
    });

    return () => {
      listeners.forEach(({ type, handler }) =>
        es.removeEventListener(type, handler as EventListener)
      );
      es.close();
      onStatusChange?.(false);
    };
  },
};
