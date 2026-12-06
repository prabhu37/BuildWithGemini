import React from 'react';
import { Monitor, Volume2 } from 'lucide-react';
import type { TvQueueItem } from '../types';

interface TvQueueViewProps {
  hospitalName: string;
  tokens: TvQueueItem[];
}

export const TvQueueView: React.FC<TvQueueViewProps> = ({ hospitalName, tokens }) => {
  return (
    <div className="tv-surface">
      <div className="tv-banner">
        <div>
          <span className="tv-live-pill">LIVE OPD WAITING-ROOM DISPLAY</span>
          <h2>{hospitalName} — OPD Token Queue Board</h2>
        </div>
        <div className="tv-audio-badge">
          <Volume2 size={18} />
          <span>Multilingual Lobby Announcements Active (6 Indian Languages)</span>
        </div>
      </div>

      {tokens.length === 0 ? (
        <div className="tv-empty">
          No active tokens in the waiting room right now. New bookings appear here live via SSE.
        </div>
      ) : (
        <div className="tv-grid">
          {tokens.map((t, idx) => (
            <div
              key={`${t.appointment_id}-${idx}`}
              className={`tv-token-card ${idx === 0 || t.queue_status === 'Called' ? 'tv-token-now' : ''}`}
            >
              <div className="tv-token-top">
                <span className="tv-token-no">{t.token_number}</span>
                <span className="tv-status-pill">
                  {t.queue_status === 'Called'
                    ? 'NOW CALLING'
                    : t.queue_status === 'In consultation'
                    ? 'IN CONSULTATION'
                    : idx === 0
                    ? 'NEXT UP'
                    : t.queue_status || 'WAITING'}
                </span>
              </div>
              <div className="tv-patient">{t.patient_name}</div>
              <div className="tv-doctor">
                {t.doctor_name} &bull; {t.department}
              </div>
              <div className="tv-room-bar">
                <Monitor size={15} />
                <strong>{t.room_no}</strong>
                <span>{t.slot_time}</span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
