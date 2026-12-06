import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  MessageSquareText,
  Send,
  ShieldAlert,
} from 'lucide-react';
import type { SessionState } from '../types';

interface VerificationBannerProps {
  sessionState: SessionState;
  onResendWhatsApp?: (phoneOverride?: string) => Promise<void>;
}

export const VerificationBanner: React.FC<VerificationBannerProps> = ({
  sessionState,
  onResendWhatsApp,
}) => {
  const { verified_patient: pat, booked_appointment: apt, whatsapp_dispatch: msg } = sessionState;
  const [showWhatsApp, setShowWhatsApp] = useState(true);
  const [customPhone, setCustomPhone] = useState('');
  const [sendingWa, setSendingWa] = useState(false);

  // Auto-open WhatsApp confirmation panel whenever a new MSG-xxxx is dispatched
  useEffect(() => {
    if (msg?.message_id) {
      setShowWhatsApp(true);
    }
  }, [msg?.message_id]);

  const isHandoff = sessionState.stage === 'STAFF_HANDOFF';
  const isGuardrail = sessionState.guardrail_triggered && !isHandoff;

  let pillText = 'READY FOR WALK-IN CHECK-IN';
  let pillClass = 'badge-idle';
  let heading = 'Speak or Select a Walk-In Scenario to Verify & Book';

  if (isHandoff) {
    pillText = 'FRONT STAFF HANDOFF • PRIORITY ALERT';
    pillClass = 'badge-alert';
    heading = 'Human Receptionist / Emergency Triage Paged';
  } else if (isGuardrail) {
    pillText = 'NON-DIAGNOSTIC GUARDRAIL ACTIVE';
    pillClass = 'badge-warn';
    heading = 'Operational Reception Only — Medical Advice Blocked';
  } else if (apt) {
    pillText = `VERIFIED BOOKING • OPD TOKEN ${apt.token_number}`;
    pillClass = 'badge-verified';
    heading = 'Patient Identity Verified & Doctor Appointment Confirmed';
  } else if (pat) {
    pillText = `PATIENT VERIFIED • UHID ${pat.patient_id}`;
    pillClass = 'badge-verified';
    heading = 'Patient Identity Verified — Checking Live Doctor Roster';
  }

  const handleSendCustom = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onResendWhatsApp || sendingWa) return;
    setSendingWa(true);
    try {
      await onResendWhatsApp(customPhone.trim() || undefined);
    } finally {
      setSendingWa(false);
    }
  };

  return (
    <section className={`verification-card ${isHandoff ? 'card-alert' : ''}`} aria-live="polite">
      <div className="verification-header-row">
        <span className={`verification-pill ${pillClass}`}>{pillText}</span>
        {msg && (
          <button
            type="button"
            className="btn-whatsapp-preview"
            onClick={() => setShowWhatsApp((s) => !s)}
          >
            <MessageSquareText size={13} />
            {showWhatsApp ? 'Hide' : 'Show'} {msg.message_id} WhatsApp
          </button>
        )}
      </div>

      <h2 className="verification-title">{heading}</h2>

      {isHandoff ? (
        <div className="verification-lines">
          <div className="v-line">
            <AlertTriangle size={14} className="v-icon-red" />
            <strong>[HANDOFF]</strong>{' '}
            {sessionState.staff_handoff_reason ||
              'Front desk staff alerted for immediate walk-in assistance.'}
          </div>
          <div className="v-line">
            <ShieldAlert size={14} className="v-icon-blue" />
            <strong>[AUDIT]</strong> Immutable NABH escalation row logged to BigQuery with PII masking.
          </div>
        </div>
      ) : pat || apt ? (
        <div className="verification-lines">
          {pat && (
            <>
              <div className="v-line">
                <span className="tag-bracket">[VERIFIED]</span>
                Patient: <strong>{pat.full_name}</strong> (Age {pat.age}) &bull; Phone:{' '}
                {pat.phone_masked} &bull; UHID: <code>{pat.patient_id}</code>
              </div>
              <div className="v-line">
                <span className="tag-bracket">[CHECKED]</span>
                ABHA ID Verified ({pat.abha_id_masked}) &bull;{' '}
                {pat.is_returning ? 'Returning Patient Profile Matched' : 'New Walk-In UHID Registered'}
              </div>
            </>
          )}
          {apt && (
            <div className="v-line booked-highlight">
              <span className="tag-bracket booked">[BOOKED]</span>
              <strong>{apt.department}</strong> &bull; {apt.doctor_name} &bull; {apt.slot_date}{' '}
              {apt.slot_time} (<strong>{apt.room_no}</strong>) &bull; Fee: ₹{apt.fee_inr}
            </div>
          )}
        </div>
      ) : (
        <div className="verification-lines muted">
          <div className="v-line">
            <CheckCircle2 size={14} className="v-icon-teal" />
            Supports <strong>Hindi, Tamil, Telugu, Kannada, Marathi &amp; Indian English</strong> (+
            Hinglish / Tanglish)
          </div>
          <div className="v-line">
            <CheckCircle2 size={14} className="v-icon-teal" />
            Atomic zero-double-booking slot lock &bull; Mandatory UHID/ABHA verification state machine
          </div>
        </div>
      )}

      {showWhatsApp && msg && (
        <div className="whatsapp-preview-box">
          <div className="whatsapp-preview-meta">
            <span>
              {msg.channel} Token ({msg.message_id}) &rarr; {msg.recipient_masked}
            </span>
            <span
              className={`wa-status-pill ${
                msg.delivery_status === 'DELIVERED' ? 'wa-delivered' : 'wa-link-ready'
              }`}
            >
              {msg.delivery_status === 'DELIVERED'
                ? `DELIVERED (${msg.provider})`
                : 'DIRECT WHATSAPP LINK READY'}
            </span>
          </div>
          <pre className="whatsapp-preview-body">{msg.localized_message}</pre>

          {msg.error && (
            <div className="wa-error-note">
              Gateway error: {msg.error} — use the direct WhatsApp button below.
            </div>
          )}

          <div className="wa-action-bar">
            {msg.wa_me_url && (
              <a
                href={msg.wa_me_url}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-open-whatsapp"
              >
                <ExternalLink size={13} />
                Open &amp; Send in WhatsApp
              </a>
            )}
            {onResendWhatsApp && (
              <form className="wa-custom-form" onSubmit={handleSendCustom}>
                <input
                  type="tel"
                  value={customPhone}
                  onChange={(e) => setCustomPhone(e.target.value)}
                  placeholder="Enter 10-digit WhatsApp no."
                  className="wa-phone-input"
                  aria-label="Send WhatsApp confirmation to custom phone number"
                />
                <button type="submit" disabled={sendingWa} className="btn-wa-resend">
                  <Send size={12} />
                  {sendingWa ? 'Sending...' : 'Send to Phone'}
                </button>
              </form>
            )}
          </div>
        </div>
      )}
    </section>
  );
};
