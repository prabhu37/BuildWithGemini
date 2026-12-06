import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  CalendarX2,
  CheckCircle2,
  Clock,
  ExternalLink,
  Globe2,
  LogOut,
  MapPin,
  MessageSquare,
  Mic,
  MicOff,
  Pause,
  RefreshCw,
  Send,
  ShieldAlert,
  UserCheck,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { LobbyAudioEngine } from '../audio/lobbyAudioEngine';
import {
  isSpeechRecognitionSupported,
  speakVernacularReply,
  startBrowserVoiceRecognition,
  stopVernacularSpeechImmediately,
} from '../audio/speechFallback';
import type {
  KioskConfig,
  LanguageCode,
  PatientRecord,
  SessionState,
} from '../types';
import { JoyaLiveAvatar } from './JoyaLiveAvatar';

interface ChatBubble {
  id: string;
  speaker: 'patient' | 'joya' | 'system';
  text: string;
  time: string;
}

interface PatientPortalProps {
  config: KioskConfig | null;
  patient: PatientRecord;
  sessionId: string;
  initialSessionState: SessionState;
  language: LanguageCode;
  onLanguageChange: (lang: LanguageCode) => void;
  onRefreshData: () => Promise<void>;
  onLogout: () => void;
  onToast: (msg: string) => void;
}

const IDLE_BARS = [0.22, 0.38, 0.54, 0.34, 0.72, 0.48, 0.32, 0.66, 0.5, 0.38, 0.62, 0.44, 0.3, 0.52, 0.4, 0.24];

const LANG_LABELS: Record<LanguageCode, string> = {
  'en-IN': 'English',
  'ta-IN': 'தமிழ்',
  'hi-IN': 'हिन्दी',
  'te-IN': 'తెలుగు',
  'kn-IN': 'ಕನ್ನಡ',
  'mr-IN': 'मराठी',
};

const LANG_ORDER: LanguageCode[] = ['en-IN', 'ta-IN', 'hi-IN', 'te-IN', 'kn-IN', 'mr-IN'];

const PERSONALIZED_GREETINGS: Record<LanguageCode, (name: string) => string> = {
  'ta-IN': (name) => `Vanakkam ${name}! Naan Joya, City Multi-Specialty Hospital reception. Ungalukku entha doctor appointment venum?`,
  'hi-IN': (name) => `Namaste ${name} ji! Main Joya hoon, City Multi-Specialty Hospital reception se. Aapko kis doctor ka appointment chahiye?`,
  'te-IN': (name) => `Namaskaram ${name} garu! Nenu Joya, City Multi-Specialty Hospital reception. Meeku ye doctor appointment kavali?`,
  'kn-IN': (name) => `Namaskara ${name} avare! Naanu Joya, City Multi-Specialty Hospital reception. Nimage yaava doctor appointment beku?`,
  'mr-IN': (name) => `Namaskar ${name} ji! Mi Joya, City Multi-Specialty Hospital reception madhun. Tumhala kontya doctor chi appointment havi ahe?`,
  'en-IN': (name) => `Hello ${name}! I am Joya at City Multi-Specialty Hospital reception. Which doctor or department would you like to book today?`,
};

function nowTimeStr(): string {
  return new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
}

export const PatientPortal: React.FC<PatientPortalProps> = ({
  config,
  patient,
  sessionId,
  initialSessionState,
  language,
  onLanguageChange,
  onRefreshData,
  onLogout,
  onToast,
}) => {
  const [sessionState, setSessionState] = useState<SessionState>(initialSessionState);
  const [messages, setMessages] = useState<ChatBubble[]>(() => [
    {
      id: 'welcome-1',
      speaker: 'joya',
      text: PERSONALIZED_GREETINGS[language](patient.full_name),
      time: nowTimeStr(),
    },
  ]);
  const [livePatientText, setLivePatientText] = useState('');
  const [liveJoyaText, setLiveJoyaText] = useState('');
  const [textInput, setTextInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [retryingWa, setRetryingWa] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const lastConfirmedAptIdRef = useRef<string | null>(null);
  const lastCancelledAptIdRef = useRef<string | null>(null);

  // Voice & Audio Engine State
  const [micActive, setMicActive] = useState(false);
  const [deskPaused, setDeskPaused] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [spectrumBars, setSpectrumBars] = useState<number[]>(IDLE_BARS);

  const audioEngineRef = useRef<LobbyAudioEngine | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const stopSpeechRecRef = useRef<(() => void) | null>(null);
  const wantMicActiveRef = useRef(false);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const reconnectAttemptsRef = useRef(0);
  const inputBufRef = useRef('');
  const outputBufRef = useRef('');
  const transcriptScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    audioEngineRef.current = new LobbyAudioEngine();
    return () => {
      wantMicActiveRef.current = false;
      if (reconnectTimerRef.current !== null) window.clearTimeout(reconnectTimerRef.current);
      if (heartbeatTimerRef.current !== null) window.clearInterval(heartbeatTimerRef.current);
      audioEngineRef.current?.stopCapture();
      audioEngineRef.current?.stopPlaybackImmediately();
      stopVernacularSpeechImmediately();
      wsRef.current?.close();
    };
  }, []);

  // Auto-scroll ONLY the bottom transcript container smoothly on every new message or streaming chunk
  useEffect(() => {
    const el = transcriptScrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  }, [messages, livePatientText, liveJoyaText]);

  // Update live equalizer from Joya's REAL 24kHz voice playback while Joya speaks!
  useEffect(() => {
    if (!isSpeaking) return;
    const timer = window.setInterval(() => {
      const liveOutBars = audioEngineRef.current?.getOutputSpectrumBars();
      if (liveOutBars) {
        setSpectrumBars(liveOutBars);
        return;
      }
      if (!micActive) {
        setSpectrumBars(
          Array.from({ length: 16 }, (_, i) =>
            Math.min(1, 0.3 + Math.abs(Math.sin(Date.now() / 140 + i * 0.6)) * 0.62)
          )
        );
      }
    }, 60);
    return () => window.clearInterval(timer);
  }, [isSpeaking, micActive]);

  const getOutputAudioLevel = useCallback(() => {
    return audioEngineRef.current?.getOutputAudioLevel() ?? 0;
  }, []);

  const appendBubble = useCallback((speaker: ChatBubble['speaker'], text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setMessages((prev) => [
      ...prev.slice(-199),
      { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, speaker, text: clean, time: nowTimeStr() },
    ]);
  }, []);

  const clearSocketTimers = useCallback(() => {
    if (reconnectTimerRef.current !== null) {
      window.clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (heartbeatTimerRef.current !== null) {
      window.clearInterval(heartbeatTimerRef.current);
      heartbeatTimerRef.current = null;
    }
  }, []);

  const stopVoiceSession = useCallback(() => {
    wantMicActiveRef.current = false;
    reconnectAttemptsRef.current = 0;
    clearSocketTimers();
    setMicActive(false);
    setIsSpeaking(false);
    audioEngineRef.current?.stopCapture();
    audioEngineRef.current?.stopPlaybackImmediately();
    stopSpeechRecRef.current?.();
    stopSpeechRecRef.current = null;
    if (wsRef.current) {
      wsRef.current.onclose = null;
      wsRef.current.onerror = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    setSpectrumBars(IDLE_BARS);
  }, [clearSocketTimers]);

  const handleTurnSubmit = useCallback(
    async (utterance: string, langOverride?: LanguageCode) => {
      const clean = utterance.trim();
      if (!clean) return;
      const targetLang = langOverride || language;
      setBusy(true);
      setDeskPaused(false);
      stopVernacularSpeechImmediately();
      audioEngineRef.current?.stopPlaybackImmediately();

      // If Gemini Live WebSocket is open, send text directly into the live conversation!
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN && config?.live_api_configured) {
        appendBubble('patient', clean);
        wsRef.current.send(JSON.stringify({ type: 'text', text: clean }));
        setBusy(false);
        return;
      }

      try {
        const res = await api.sendReceptionTurn({
          session_id: sessionId,
          utterance: clean,
          language: targetLang,
          reset_session: false,
        });
        appendBubble('patient', res.patient_transcript_masked);
        appendBubble('joya', res.joya_reply);
        setSessionState(res.session_state);

        speakVernacularReply(
          res.joya_reply,
          targetLang,
          () => setIsSpeaking(true),
          () => {
            setIsSpeaking(false);
            setSpectrumBars(IDLE_BARS);
          }
        );

        await onRefreshData();
      } catch (err) {
        onToast(`Reception error: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBusy(false);
      }
    },
    [appendBubble, config?.live_api_configured, language, onRefreshData, onToast, sessionId]
  );

  const openGeminiLiveSocket = useCallback(
    (targetLang: LanguageCode, shouldGreet = true) => {
      const engine = audioEngineRef.current;
      if (!engine || !wantMicActiveRef.current) return;

      clearSocketTimers();
      if (wsRef.current) {
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close();
        wsRef.current = null;
      }

      const ws = new WebSocket(
        api.buildLiveWsUrl(sessionId, targetLang, shouldGreet, patient.full_name)
      );
      wsRef.current = ws;

      ws.onopen = () => {
        reconnectAttemptsRef.current = 0;
        setMicActive(true);

        engine.updateCallbacks({
          onPcmChunk: (b64) => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'audio', data: b64 }));
            }
          },
          onSpectrum: (bars) => {
            setSpectrumBars(bars);
          },
          onBargeIn: () => {
            setIsSpeaking(false);
            outputBufRef.current = '';
            setLiveJoyaText('');
          },
        });

        heartbeatTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'ping' }));
          }
        }, 20_000);
      };

      ws.onmessage = (ev) => {
        const msg = JSON.parse(ev.data);
        if (msg.type === 'session_ready') {
          onToast(`Live voice connected (${msg.region || 'Gemini 3.8 Live'}). Speak naturally!`);
        } else if (msg.type === 'audio' && msg.data) {
          setIsSpeaking(true);
          engine.enqueuePcm24k(msg.data, msg.sample_rate || 24000);
        } else if (msg.type === 'interrupted') {
          engine.stopPlaybackImmediately();
          setIsSpeaking(false);
          if (outputBufRef.current.trim()) {
            appendBubble('joya', outputBufRef.current);
          }
          outputBufRef.current = '';
          setLiveJoyaText('');
        } else if (msg.type === 'input_transcript' && msg.text) {
          if (outputBufRef.current.trim()) {
            appendBubble('joya', outputBufRef.current);
            outputBufRef.current = '';
            setLiveJoyaText('');
          }
          inputBufRef.current += msg.text;
          setLivePatientText(inputBufRef.current.trim());
        } else if (msg.type === 'output_transcript' && msg.text) {
          if (inputBufRef.current.trim()) {
            appendBubble('patient', inputBufRef.current);
            inputBufRef.current = '';
            setLivePatientText('');
          }
          outputBufRef.current += msg.text;
          setLiveJoyaText(outputBufRef.current.trim());
        } else if (msg.type === 'tool_executed') {
          if (msg.session_state) {
            setSessionState(msg.session_state);
            const cancelled = msg.session_state.cancelled_appointment;
            const wa = msg.session_state.whatsapp_dispatch;
            if (cancelled?.appointment_id && msg.session_state.stage === 'CANCELLED') {
              onToast(`Appointment ${cancelled.appointment_id} cancelled & slot released.`);
            } else if (wa?.message_id) {
              if (wa.delivery_status === 'DELIVERED') {
                onToast('Appointment confirmed & WhatsApp message delivered successfully.');
              } else {
                onToast(`Booking confirmed! Check WhatsApp status card below.`);
              }
            }
          }
          void onRefreshData();
        } else if (msg.type === 'turn_complete') {
          setIsSpeaking(false);
          if (inputBufRef.current.trim()) {
            appendBubble('patient', inputBufRef.current);
            inputBufRef.current = '';
            setLivePatientText('');
          }
          if (outputBufRef.current.trim()) {
            appendBubble('joya', outputBufRef.current);
            outputBufRef.current = '';
            setLiveJoyaText('');
          }
        } else if (msg.type === 'error' && msg.message) {
          onToast(msg.message);
        }
      };

      ws.onerror = () => {
        // Handled by onclose auto-reconnect
      };

      ws.onclose = () => {
        clearSocketTimers();
        if (!wantMicActiveRef.current) {
          setMicActive(false);
          return;
        }
        reconnectAttemptsRef.current += 1;
        if (reconnectAttemptsRef.current <= 6) {
          const delayMs = Math.min(4000, 600 * reconnectAttemptsRef.current);
          onToast(`Re-syncing Gemini 3.8 Live voice (${reconnectAttemptsRef.current}/6)...`);
          reconnectTimerRef.current = window.setTimeout(() => {
            openGeminiLiveSocket(targetLang, false);
          }, delayMs);
        } else {
          onToast('Voice connection ended after retries — tap the microphone to reconnect.');
          stopVoiceSession();
        }
      };
    },
    [appendBubble, clearSocketTimers, onRefreshData, onToast, patient.full_name, sessionId, stopVoiceSession]
  );

  const handleToggleMic = useCallback(async () => {
    if (micActive || wantMicActiveRef.current) {
      stopVoiceSession();
      onToast('Microphone paused.');
      return;
    }

    setDeskPaused(false);
    const engine = audioEngineRef.current;
    if (!engine) return;
    engine.noiseGateEnabled = true;

    if (config?.live_api_configured) {
      try {
        wantMicActiveRef.current = true;
        reconnectAttemptsRef.current = 0;
        inputBufRef.current = '';
        outputBufRef.current = '';
        setLivePatientText('');
        setLiveJoyaText('');

        await engine.startCapture({
          onSpectrum: (bars) => {
            setSpectrumBars(bars);
          },
          onBargeIn: () => {
            setIsSpeaking(false);
          },
        });

        setMicActive(true);
        openGeminiLiveSocket(language, true);
        return;
      } catch (err) {
        onToast(`Microphone error: ${err instanceof Error ? err.message : String(err)}`);
        stopVoiceSession();
        return;
      }
    }

    // Fallback Web Speech API if Live API not configured
    try {
      setMicActive(true);
      stopVernacularSpeechImmediately();
      setIsSpeaking(false);

      // Speak personalized greeting immediately in fallback mode too
      speakVernacularReply(
        PERSONALIZED_GREETINGS[language](patient.full_name),
        language,
        () => setIsSpeaking(true),
        () => {
          setIsSpeaking(false);
          setSpectrumBars(IDLE_BARS);
        }
      );

      engine
        .startCapture({
          onSpectrum: (bars) => {
            setSpectrumBars(bars);
          },
          onBargeIn: () => {
            stopVernacularSpeechImmediately();
            setIsSpeaking(false);
          },
        })
        .catch(() => {});

      if (isSpeechRecognitionSupported()) {
        onToast(`Listening in ${LANG_LABELS[language]} — speak naturally.`);
        stopSpeechRecRef.current = startBrowserVoiceRecognition(
          language,
          (interim) => setLivePatientText(interim),
          (finalText) => {
            setLivePatientText('');
            stopVoiceSession();
            void handleTurnSubmit(finalText, language);
          },
          () => {
            setMicActive(false);
            engine.stopCapture();
          }
        );
      } else {
        onToast('Microphone visualizer active — type your request below if Speech API is unsupported.');
      }
    } catch {
      stopVoiceSession();
    }
  }, [
    config?.live_api_configured,
    handleTurnSubmit,
    language,
    micActive,
    onToast,
    openGeminiLiveSocket,
    stopVoiceSession,
  ]);

  const handleSwitchLanguage = (nextLang: LanguageCode) => {
    onLanguageChange(nextLang);
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'switch_language', language: nextLang }));
      onToast(`Switched live voice language to ${LANG_LABELS[nextLang]}.`);
    } else if (config?.languages[nextLang]?.greeting) {
      appendBubble('joya', config.languages[nextLang].greeting);
    }
  };

  const handleNewConversation = async () => {
    try {
      const res = await api.resetSession(sessionId, language, true);
      setSessionState(res.session_state);
      setMessages([
        {
          id: `new-${Date.now()}`,
          speaker: 'joya',
          text:
            config?.languages[language]?.greeting ||
            `Ready for your next appointment, ${patient.full_name}. Which doctor or time would you like?`,
          time: nowTimeStr(),
        },
      ]);
      onToast('Started a fresh reception conversation.');
    } catch {
      onToast('Could not reset conversation.');
    }
  };

  const handleRetryWhatsApp = async () => {
    if (!sessionState.booked_appointment) return;
    setRetryingWa(true);
    try {
      const res = await api.sendWhatsAppConfirmation({
        session_id: sessionId,
        appointment_id: sessionState.booked_appointment.appointment_id,
        language,
      });
      if (res.dispatch) {
        setSessionState((prev) => ({ ...prev, whatsapp_dispatch: res.dispatch || null }));
        if (res.dispatch.delivery_status === 'DELIVERED') {
          onToast('WhatsApp message delivered successfully.');
        } else {
          onToast(res.dispatch.error || 'WhatsApp not confirmed by provider yet.');
        }
      }
    } catch (err) {
      onToast(`WhatsApp retry failed: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setRetryingWa(false);
    }
  };

  const handleTextFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!textInput.trim() || busy) return;
    const msg = textInput.trim();
    setTextInput('');
    void handleTurnSubmit(msg);
  };

  const bookedApt = sessionState.booked_appointment;
  const cancelledApt = sessionState.cancelled_appointment || null;
  const wa = sessionState.whatsapp_dispatch;
  const waConfirmed =
    wa?.delivery_status === 'DELIVERED' ||
    wa?.delivery_status === 'READ' ||
    wa?.delivery_status === 'SENT';
  const cancelWaConfirmed =
    cancelledApt?.whatsapp_delivery_status === 'DELIVERED' ||
    cancelledApt?.whatsapp_delivery_status === 'READ' ||
    cancelledApt?.whatsapp_delivery_status === 'SENT';

  // Auto-open centered confirmation dialog whenever a new appointment is confirmed
  useEffect(() => {
    const aptId = bookedApt?.appointment_id || null;
    if (aptId && aptId !== lastConfirmedAptIdRef.current) {
      lastConfirmedAptIdRef.current = aptId;
      setCancelDialogOpen(false);
      setConfirmDialogOpen(true);
    } else if (!aptId) {
      lastConfirmedAptIdRef.current = null;
      setConfirmDialogOpen(false);
    }
  }, [bookedApt?.appointment_id]);

  // Auto-open centered cancellation dialog whenever an appointment is cancelled
  useEffect(() => {
    const cancelId = cancelledApt?.appointment_id || null;
    if (cancelId && cancelId !== lastCancelledAptIdRef.current) {
      lastCancelledAptIdRef.current = cancelId;
      setConfirmDialogOpen(false);
      setCancelDialogOpen(true);
    } else if (!cancelId) {
      lastCancelledAptIdRef.current = null;
      setCancelDialogOpen(false);
    }
  }, [cancelledApt?.appointment_id]);

  // Close dialogs on Escape key
  useEffect(() => {
    if (!confirmDialogOpen && !cancelDialogOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setConfirmDialogOpen(false);
        setCancelDialogOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [confirmDialogOpen, cancelDialogOpen]);

  return (
    <div className="patient-portal-shell">
      {/* Patient Portal Top Header */}
      <header className="patient-topbar">
        <div className="brand-lockup">
          <div className="brand-cross-badge" aria-hidden="true">
            <span>+</span>
          </div>
          <div>
            <div className="brand-hospital">{config?.hospital_name || 'City Multi-Specialty Hospital'}</div>
            <div className="brand-tagline">
              <strong>Aarogya Desk AI</strong> &nbsp;|&nbsp; Voice-First Patient Reception
            </div>
          </div>
        </div>

        <div className="patient-topbar-controls">
          <div className="patient-identity-pill">
            <UserCheck size={14} />
            <span>
              <strong>{patient.full_name}</strong> &middot; {patient.patient_id} &middot; {patient.phone_masked}
            </span>
          </div>

          <div className="inline-lang-select" aria-label="Active reception language">
            <Globe2 size={14} />
            <select
              aria-label="Select reception language"
              value={language}
              onChange={(e) => handleSwitchLanguage(e.target.value as LanguageCode)}
            >
              {LANG_ORDER.map((code) => (
                <option key={code} value={code}>
                  {LANG_LABELS[code]} ({code})
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            className="btn-topbar-subtle"
            onClick={() => {
              stopVoiceSession();
              onLogout();
            }}
          >
            <LogOut size={14} /> Sign Out
          </button>
        </div>
      </header>

      {/* Main Split-Screen Workspace: Left = Live Voice Stage, Right = Live Scrollable Transcript */}
      <main className="patient-split-grid voice-transcript-split">
        {/* LEFT COLUMN: Dedicated Live Voice Conversation Stage */}
        <div className="patient-voice-column">
          <section className="voice-stage-card voice-left-card" aria-label="Live Voice Conversation">
            <div className="voice-orb-stage">
              <JoyaLiveAvatar
                micActive={micActive}
                isSpeaking={isSpeaking}
                deskPaused={deskPaused}
                getOutputLevel={getOutputAudioLevel}
                onClick={() => void handleToggleMic()}
              />

              <div className="voice-orb-copy">
                <h2>
                  {micActive
                    ? isSpeaking
                      ? 'Joya is replying...'
                      : 'Listening — speak naturally'
                    : 'How can I help you today?'}
                </h2>
                <p>
                  {micActive
                    ? `Active language: ${LANG_LABELS[language]}. Book or cancel an appointment naturally by voice.`
                    : `Tap Joya to start live voice reception in ${LANG_LABELS[language]} — book or cancel appointments effortlessly.`}
                </p>
              </div>

              {/* 16-Bar Live Audio Equalizer */}
              <div className="voice-equalizer" aria-hidden="true">
                {spectrumBars.map((bar, idx) => (
                  <span
                    key={idx}
                    className={`eq-bar ${micActive || isSpeaking ? 'lit' : ''}`}
                    style={{ height: `${Math.max(12, Math.round(bar * 44))}px` }}
                  />
                ))}
              </div>

              {/* Primary Voice Controls */}
              <div className="voice-action-controls">
                <button
                  type="button"
                  className={`btn-mic-primary ${micActive ? 'stop' : 'start'}`}
                  onClick={() => void handleToggleMic()}
                >
                  {micActive ? <MicOff size={16} /> : <Mic size={16} />}
                  {micActive ? 'End Voice Session' : 'Activate Live Voice'}
                </button>
                <button
                  type="button"
                  className="btn-mic-secondary"
                  onClick={() => {
                    stopVernacularSpeechImmediately();
                    audioEngineRef.current?.stopPlaybackImmediately();
                    setIsSpeaking(false);
                    setDeskPaused((p) => !p);
                  }}
                >
                  <Pause size={15} /> {deskPaused ? 'Resume' : 'Pause Audio'}
                </button>
              </div>
            </div>
          </section>

          {/* Compact Re-open Pill when Confirmation Dialog is minimized */}
          {bookedApt && !confirmDialogOpen && (
            <div className="confirm-minimized-bar">
              <div className="confirm-min-left">
                <CheckCircle2 size={18} className="wa-icon-ok" />
                <span>
                  <strong>Appointment Confirmed:</strong> {bookedApt.doctor_name} &middot;{' '}
                  {bookedApt.slot_time} &middot; <strong>Token {bookedApt.token_number}</strong>
                </span>
              </div>
              <button
                type="button"
                className="btn-reopen-confirm"
                onClick={() => setConfirmDialogOpen(true)}
              >
                <CalendarCheck2 size={14} /> View Confirmation
              </button>
            </div>
          )}
        </div>

        {/* RIGHT COLUMN: Dedicated Scrollable Live Transcription & Messages */}
        <section className="transcript-bottom-card transcript-right-card" aria-label="Live Conversation Transcript">
          <div className="transcript-card-header">
            <div className="transcript-header-left">
              <MessageSquare size={15} />
              <h3>Live Conversation Transcript</h3>
            </div>
            {sessionState.guardrail_triggered && (
              <div className="transcript-header-right">
                <span className="guardrail-chip-light">
                  <ShieldAlert size={12} /> Clinical Safety Guardrail Active
                </span>
              </div>
            )}
          </div>

          <div
            ref={transcriptScrollRef}
            className="transcript-scroll-area dedicated"
            aria-live="polite"
          >
            {messages.map((m) => (
              <div key={m.id} className={`chat-row chat-${m.speaker}`}>
                <div className="chat-bubble light-surface">
                  <div className="chat-meta">
                    <strong>
                      {m.speaker === 'patient'
                        ? patient.full_name
                        : m.speaker === 'joya'
                        ? 'Joya (Aarogya Desk AI)'
                        : 'Hospital Desk'}
                    </strong>
                    <span>{m.time}</span>
                  </div>
                  <p>{m.text}</p>
                </div>
              </div>
            ))}

            {livePatientText && (
              <div className="chat-row chat-patient">
                <div className="chat-bubble light-surface streaming">
                  <div className="chat-meta">
                    <strong>{patient.full_name} (speaking…)</strong>
                  </div>
                  <p>{livePatientText}</p>
                </div>
              </div>
            )}

            {liveJoyaText && (
              <div className="chat-row chat-joya">
                <div className="chat-bubble light-surface streaming">
                  <div className="chat-meta">
                    <strong>Joya (replying…)</strong>
                  </div>
                  <p>{liveJoyaText}</p>
                </div>
              </div>
            )}
          </div>

          {/* Pinned Text Fallback Footer inside Right Transcript View */}
          <div className="transcript-footer-bar">
            <form className="text-fallback-form light" onSubmit={handleTextFormSubmit}>
              <input
                type="text"
                aria-label="Text fallback message"
                placeholder={`Text fallback: type your request in ${LANG_LABELS[language]}...`}
                value={textInput}
                onChange={(e) => setTextInput(e.target.value)}
                disabled={busy}
              />
              <button type="submit" disabled={busy || !textInput.trim()}>
                <Send size={15} />
                <span>{busy ? 'Sending…' : 'Send'}</span>
              </button>
            </form>
          </div>
        </section>
      </main>

      {/* Centered Modal Dialog Window for Appointment Confirmed */}
      {bookedApt && confirmDialogOpen && (
        <div
          className="confirm-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setConfirmDialogOpen(false);
          }}
        >
          <section
            className="confirm-modal-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-dialog-title"
          >
            <button
              type="button"
              className="confirm-modal-close"
              aria-label="Close appointment confirmation"
              onClick={() => setConfirmDialogOpen(false)}
            >
              <X size={18} />
            </button>

            <div className="confirm-modal-hero">
              <div className="confirm-check-circle lg">
                <CheckCircle2 size={30} />
              </div>
              <h2 id="confirm-dialog-title">Appointment Confirmed!</h2>
              <p>Slot atomically locked in HMIS &amp; synced live to Admin Operations.</p>

              <div className="confirm-token-box modal-token">
                <span>OPD QUEUE TOKEN</span>
                <strong>{bookedApt.token_number}</strong>
              </div>
            </div>

            <div className="confirm-details-grid modal-grid">
              <div className="confirm-detail-cell">
                <span className="cd-label">Appointment ID</span>
                <strong className="cd-mono">{bookedApt.appointment_id}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">Doctor</span>
                <strong>{bookedApt.doctor_name}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">Department</span>
                <strong>{bookedApt.department}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">
                  <Clock size={12} /> Date &amp; Time
                </span>
                <strong>
                  {bookedApt.slot_date} &middot; {bookedApt.slot_time}
                </strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">
                  <MapPin size={12} /> Consultation Room
                </span>
                <strong>{bookedApt.room_no}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">OPD Consultation Fee</span>
                <strong>₹{bookedApt.fee_inr}</strong>
              </div>
            </div>

            {/* Truthful WhatsApp Delivery Status (NEVER fake success!) */}
            <div className={`whatsapp-truth-box ${waConfirmed ? 'wa-confirmed' : 'wa-pending'}`}>
              <div className="wa-truth-head">
                {waConfirmed ? (
                  <CheckCircle2 size={17} className="wa-icon-ok" />
                ) : (
                  <AlertTriangle size={17} className="wa-icon-warn" />
                )}
                <div className="wa-truth-text">
                  <strong>
                    {waConfirmed
                      ? 'WhatsApp Message Delivered Successfully'
                      : wa?.delivery_status === 'FAILED_FALLBACK_LINK'
                      ? 'WhatsApp Delivery Not Confirmed by Messaging Provider'
                      : 'WhatsApp Confirmation Pending Provider Acceptance'}
                  </strong>
                  <span>
                    {waConfirmed
                      ? `Appointment confirmation sent to ${wa?.recipient_masked}`
                      : wa?.error ||
                        'Messaging provider has not confirmed delivery yet. Your appointment is confirmed on screen.'}
                  </span>
                </div>
              </div>

              <div className="wa-truth-actions">
                {!waConfirmed && (
                  <button
                    type="button"
                    className="btn-wa-retry"
                    disabled={retryingWa}
                    onClick={() => void handleRetryWhatsApp()}
                  >
                    <RefreshCw size={13} /> {retryingWa ? 'Retrying…' : 'Retry Meta Send'}
                  </button>
                )}
                {wa?.wa_me_url && (
                  <a
                    href={wa.wa_me_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-wa-link"
                  >
                    <ExternalLink size={13} /> Open in WhatsApp
                  </a>
                )}
              </div>
            </div>

            <div className="confirm-modal-footer">
              <button
                type="button"
                className="btn-modal-secondary"
                onClick={() => setConfirmDialogOpen(false)}
              >
                Done
              </button>
              <button
                type="button"
                className="btn-modal-primary"
                onClick={() => {
                  setConfirmDialogOpen(false);
                  void handleNewConversation();
                }}
              >
                <CalendarCheck2 size={15} /> Book Another Appointment
              </button>
            </div>
          </section>
        </div>
      )}

      {/* Centered Modal Dialog Window for Appointment Cancelled */}
      {cancelledApt && cancelDialogOpen && (
        <div
          className="confirm-modal-backdrop"
          role="presentation"
          onClick={(e) => {
            if (e.target === e.currentTarget) setCancelDialogOpen(false);
          }}
        >
          <section
            className="confirm-modal-dialog cancel-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="cancel-dialog-title"
          >
            <button
              type="button"
              className="confirm-modal-close"
              aria-label="Close appointment cancellation"
              onClick={() => setCancelDialogOpen(false)}
            >
              <X size={18} />
            </button>

            <div className="confirm-modal-hero">
              <div className="cancel-check-circle lg">
                <CalendarX2 size={30} />
              </div>
              <h2 id="cancel-dialog-title" className="cancel-title">
                Appointment Cancelled
              </h2>
              <p>Your appointment has been cancelled and the doctor slot is now released.</p>
            </div>

            <div className="confirm-details-grid modal-grid">
              <div className="confirm-detail-cell">
                <span className="cd-label">Cancelled ID</span>
                <strong className="cd-mono">{cancelledApt.appointment_id}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">Doctor</span>
                <strong>{cancelledApt.doctor_name}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">Department</span>
                <strong>{cancelledApt.department}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">
                  <Clock size={12} /> Released Slot
                </span>
                <strong>
                  {cancelledApt.slot_date} &middot; {cancelledApt.slot_time}
                </strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">
                  <MapPin size={12} /> Room
                </span>
                <strong>{cancelledApt.room_no}</strong>
              </div>
              <div className="confirm-detail-cell">
                <span className="cd-label">Released Token</span>
                <strong>{cancelledApt.token_number}</strong>
              </div>
            </div>

            {cancelWaConfirmed && (
              <div className="whatsapp-truth-box wa-confirmed">
                <div className="wa-truth-head">
                  <CheckCircle2 size={17} className="wa-icon-ok" />
                  <div className="wa-truth-text">
                    <strong>WhatsApp Cancellation Sent Successfully</strong>
                    <span>Notification sent to {cancelledApt.whatsapp_recipient_masked}</span>
                  </div>
                </div>
              </div>
            )}

            <div className="confirm-modal-footer">
              <button
                type="button"
                className="btn-modal-secondary"
                onClick={() => setCancelDialogOpen(false)}
              >
                Done
              </button>
              <button
                type="button"
                className="btn-modal-primary"
                onClick={() => {
                  setCancelDialogOpen(false);
                  void handleNewConversation();
                }}
              >
                <CalendarCheck2 size={15} /> Book New Appointment
              </button>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
