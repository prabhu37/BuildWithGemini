import React from 'react';
import { Download } from 'lucide-react';
import type { OpsDigest } from '../types';

interface OpsDigestPanelProps {
  digest: OpsDigest | null;
}

export const OpsDigestPanel: React.FC<OpsDigestPanelProps> = ({ digest }) => {
  const pct = digest?.auto_booked_percent ?? 97;
  const radius = 44;
  const circumference = 2 * Math.PI * radius;
  const dashOffset = circumference - (pct / 100) * circumference;

  return (
    <aside className="ops-panel" aria-label="Hospital Reception Operations Digest">
      <div className="ops-header">Hospital Reception Operations Digest</div>

      <div className="ops-body">
        {/* Card 1: Today's Automated Reception Ops */}
        <section className="ops-card">
          <h3 className="ops-card-title">Today&apos;s Automated Reception Ops</h3>
          <div className="ops-gauge-grid">
            <div className="donut-wrap" aria-label={`${pct}% Auto-Booked`}>
              <svg viewBox="0 0 110 110" className="donut-svg">
                <circle
                  cx="55"
                  cy="55"
                  r={radius}
                  fill="none"
                  stroke="#e2e8f0"
                  strokeWidth="10"
                />
                <circle
                  cx="55"
                  cy="55"
                  r={radius}
                  fill="none"
                  stroke="#16a34a"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={circumference}
                  strokeDashoffset={dashOffset}
                  transform="rotate(-90 55 55)"
                  className="donut-progress"
                />
              </svg>
              <div className="donut-center">
                <span className="donut-pct">{pct}%</span>
                <span className="donut-sub">Auto-Booked</span>
              </div>
            </div>

            <div className="ops-kpi-stack">
              <div className="ops-kpi-row">
                <span className="ops-kpi-num num-blue">{digest?.patients_verified ?? 264}</span>
                <span className="ops-kpi-label">Patients Verified (PAT)</span>
              </div>
              <div className="ops-kpi-row">
                <span className="ops-kpi-num num-green">{digest?.doctor_slots_booked ?? 248}</span>
                <span className="ops-kpi-label">Doctor Slots Booked (APT)</span>
              </div>
              <div className="ops-kpi-row">
                <span className="ops-kpi-num num-teal">{digest?.whatsapp_tokens_sent ?? 248}</span>
                <span className="ops-kpi-label">WhatsApp Tokens Sent (MSG)</span>
              </div>
            </div>
          </div>
        </section>

        {/* Card 2: Patient Bookings by Indian Language */}
        <section className="ops-card">
          <h3 className="ops-card-title">Patient Bookings by Indian Language</h3>
          <div className="lang-bars">
            {(digest?.languages_breakdown ?? []).map((lang) => (
              <div key={lang.key} className="lang-bar-row">
                <span className="lang-bar-label">{lang.label}</span>
                <div className="lang-bar-track">
                  <div
                    className="lang-bar-fill"
                    style={{
                      width: `${Math.max(4, Math.min(100, lang.percent * 2.3))}%`,
                      backgroundColor: lang.color,
                    }}
                  />
                </div>
                <span className="lang-bar-pct" style={{ color: lang.color }}>
                  {lang.percent}%
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Card 3: BigQuery / HMIS Verified Appointment Log */}
        <section className="ops-audit-card">
          <div className="ops-audit-header">
            <span>BigQuery / HMIS Verified Appointment Log</span>
            <a
              href="/api/ops/audit/export"
              download="arogyadesk_nabh_audit.csv"
              className="btn-export-csv"
              title="Export immutable NABH/ABDM audit CSV"
            >
              <Download size={12} />
              NABH CSV
            </a>
          </div>
          <div className="ops-audit-list">
            {(digest?.audit_log ?? []).slice(0, 8).map((row) => (
              <div key={row.audit_id} className="audit-row">
                <span className="audit-time">{row.timestamp_display}</span>
                <code className="audit-ref">{row.ref_id}</code>
                <span className="audit-patient">{row.patient_name}</span>
                <span className="audit-summary">{row.summary}</span>
                <span className={`audit-status status-${row.status.toLowerCase()}`}>
                  {row.status}
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    </aside>
  );
};
