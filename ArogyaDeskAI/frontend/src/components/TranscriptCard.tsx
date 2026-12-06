import React, { useState } from 'react';
import { RotateCcw, Send, Sparkles } from 'lucide-react';
import type { DemoScenario, LanguageCode } from '../types';

interface TranscriptCardProps {
  languageCodeMixLabel: string;
  languageShort: string;
  patientTranscript: string;
  joyaReply: string;
  busy: boolean;
  scenarios: DemoScenario[];
  onSubmitUtterance: (text: string, langOverride?: LanguageCode, resetSession?: boolean) => void;
  onResetDemoSlots: () => void;
}

export const TranscriptCard: React.FC<TranscriptCardProps> = ({
  languageCodeMixLabel,
  languageShort,
  patientTranscript,
  joyaReply,
  busy,
  scenarios,
  onSubmitUtterance,
  onResetDemoSlots,
}) => {
  const [draft, setDraft] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = draft.trim();
    if (!clean || busy) return;
    onSubmitUtterance(clean);
    setDraft('');
  };

  return (
    <section className="transcript-card" aria-live="polite">
      <div className="transcript-header-row">
        <span className="transcript-kicker">
          LIVE PATIENT VOICE TRANSCRIPT ({languageCodeMixLabel})
        </span>
        <button
          type="button"
          className="btn-reset-demo"
          onClick={onResetDemoSlots}
          title="Reset OPD doctor slots to AVAILABLE for fresh demo replay"
        >
          <RotateCcw size={12} />
          Reset Demo Slots
        </button>
      </div>

      <div className="transcript-dialogue">
        <p className="transcript-patient">
          <strong>Patient:</strong> &ldquo;{patientTranscript}&rdquo;
        </p>
        <p className="transcript-joya">
          <strong>Joya ({languageShort}):</strong> &ldquo;{joyaReply}&rdquo;
        </p>
      </div>

      {/* Interactive Voice/Text Utterance Input */}
      <form className="transcript-form" onSubmit={handleSubmit}>
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Speak or type in ${languageShort} / Hinglish / Tanglish (e.g. "Naan Lakshmi, 98401... Dr. Priya 11:30 venum")`}
          disabled={busy}
          className="transcript-input"
        />
        <button type="submit" disabled={busy || !draft.trim()} className="btn-send-turn">
          <Send size={14} />
          {busy ? 'Running...' : 'Send'}
        </button>
      </form>

      {/* 1-Click Hackathon Demo Walkthrough Scenarios */}
      <div className="scenario-strip">
        <span className="scenario-strip-label">
          <Sparkles size={12} /> Quick Demo Walkthroughs:
        </span>
        <div className="scenario-pills">
          {scenarios.map((sc) => (
            <button
              key={sc.id}
              type="button"
              disabled={busy}
              className={`scenario-pill ${sc.id.startsWith('guardrail') ? 'guardrail-pill' : ''}`}
              title={sc.description}
              onClick={() => onSubmitUtterance(sc.utterance, sc.language, true)}
            >
              {sc.label}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
};
