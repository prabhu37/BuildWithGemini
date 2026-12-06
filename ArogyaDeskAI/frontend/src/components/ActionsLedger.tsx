import React from 'react';
import type { ActionExecutionRecord } from '../types';

interface ActionsLedgerProps {
  actions: ActionExecutionRecord[];
}

export const ActionsLedger: React.FC<ActionsLedgerProps> = ({ actions }) => {
  return (
    <section className="actions-card" aria-live="polite">
      <div className="actions-header">VERIFIED RECEPTION ACTIONS EXECUTED BY GEMINI LIVE</div>
      <div className="actions-body">
        {actions.length === 0 ? (
          <div className="actions-empty">
            No backend HMIS tools executed yet. Activate voice or click a demo scenario to watch Gemini Live invoke{' '}
            <code>verify_patient_record()</code> &rarr; <code>check_doctor_availability()</code> &rarr;{' '}
            <code>book_doctor_appointment()</code> &rarr; <code>send_appointment_confirmation()</code>.
          </div>
        ) : (
          actions.map((act, idx) => (
            <div key={`${act.tool_name}-${idx}`} className={`action-row border-${act.badge_color}`}>
              <span className={`action-badge badge-${act.badge_color}`}>
                {act.status} {act.ref_id}
              </span>
              <code className="action-tool-name">{act.tool_name}</code>
              <span className="action-arrow">&rarr;</span>
              <span className="action-summary">{act.summary}</span>
            </div>
          ))
        )}
      </div>
    </section>
  );
};
