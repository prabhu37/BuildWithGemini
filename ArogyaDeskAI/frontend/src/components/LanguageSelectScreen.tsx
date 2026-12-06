import React from 'react';
import { ArrowLeft, ArrowRight, Check, Globe2, UserCheck } from 'lucide-react';
import type { LanguageCode, PatientRecord } from '../types';

interface LanguageSelectScreenProps {
  hospitalName: string;
  patient: PatientRecord;
  selectedLanguage: LanguageCode;
  onSelectLanguage: (lang: LanguageCode) => void;
  onContinue: () => void;
  onBack: () => void;
}

const LANGUAGE_OPTIONS: Array<{
  code: LanguageCode;
  nativeName: string;
  englishName: string;
  greetingHint: string;
}> = [
  { code: 'en-IN', nativeName: 'English', englishName: 'Indian English', greetingHint: 'Hello' },
  { code: 'ta-IN', nativeName: 'தமிழ்', englishName: 'Tamil', greetingHint: 'வணக்கம்' },
  { code: 'hi-IN', nativeName: 'हिन्दी', englishName: 'Hindi', greetingHint: 'नमस्ते' },
  { code: 'te-IN', nativeName: 'తెలుగు', englishName: 'Telugu', greetingHint: 'నమస్కారం' },
  { code: 'kn-IN', nativeName: 'ಕನ್ನಡ', englishName: 'Kannada', greetingHint: 'ನಮಸ್ಕಾರ' },
  { code: 'mr-IN', nativeName: 'मराठी', englishName: 'Marathi', greetingHint: 'नमस्कार' },
];

export const LanguageSelectScreen: React.FC<LanguageSelectScreenProps> = ({
  hospitalName,
  patient,
  selectedLanguage,
  onSelectLanguage,
  onContinue,
  onBack,
}) => {
  return (
    <div className="lang-select-page">
      <header className="login-topbar">
        <div className="brand-lockup">
          <div className="brand-cross-badge" aria-hidden="true">
            <span>+</span>
          </div>
          <div>
            <div className="brand-hospital">{hospitalName}</div>
            <div className="brand-tagline">
              <strong>Aarogya Desk AI</strong> &nbsp;|&nbsp; Patient Reception
            </div>
          </div>
        </div>
        <button type="button" className="btn-ghost-light" onClick={onBack}>
          <ArrowLeft size={15} /> Back to Login
        </button>
      </header>

      <main className="lang-select-main">
        <section className="lang-select-card">
          <div className="lang-verified-pill">
            <UserCheck size={15} />
            <span>
              Verified: <strong>{patient.full_name}</strong> ({patient.patient_id} &middot; {patient.phone_masked})
            </span>
          </div>

          <div className="lang-card-header">
            <div className="lang-globe-icon" aria-hidden="true">
              <Globe2 size={24} />
            </div>
            <h1>Choose your language</h1>
            <p>Speak or type in your preferred language during live reception.</p>
          </div>

          <div className="lang-options-list" role="radiogroup" aria-label="Preferred Language">
            {LANGUAGE_OPTIONS.map((opt) => {
              const isSelected = selectedLanguage === opt.code;
              return (
                <button
                  key={opt.code}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  className={`lang-option-row ${isSelected ? 'selected' : ''}`}
                  onClick={() => onSelectLanguage(opt.code)}
                >
                  <span className={`lang-radio-dot ${isSelected ? 'checked' : ''}`}>
                    {isSelected && <Check size={12} />}
                  </span>
                  <span className="lang-native-title">{opt.nativeName}</span>
                  <span className="lang-english-sub">{opt.englishName}</span>
                  <span className="lang-greeting-chip">{opt.greetingHint}</span>
                </button>
              );
            })}
          </div>

          <button type="button" className="btn-login-primary" onClick={onContinue}>
            Continue to Live Voice Reception
            <ArrowRight size={17} />
          </button>
        </section>
      </main>
    </div>
  );
};
