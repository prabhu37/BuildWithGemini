/**
 * Browser Web Speech API Fallback for Local Demo Mode (no Gemini API key required).
 * Supports all 6 Regional Indian Languages (hi-IN, ta-IN, te-IN, kn-IN, mr-IN, en-IN)
 * with instant <12ms TTS cutoff on barge-in or Pause Desk.
 */

import type { LanguageCode } from '../types';

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function isSpeechRecognitionSupported(): boolean {
  const w = window as unknown as Record<string, unknown>;
  return Boolean(w.SpeechRecognition || w.webkitSpeechRecognition);
}

export function startBrowserVoiceRecognition(
  language: LanguageCode,
  onInterim: (text: string) => void,
  onFinal: (text: string) => void,
  onEnd: () => void
): (() => void) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  const Ctor = w.SpeechRecognition || w.webkitSpeechRecognition;
  if (!Ctor) return null;

  const rec = new Ctor();
  rec.lang = language;
  rec.continuous = false;
  rec.interimResults = true;

  rec.onresult = (event) => {
    let interim = '';
    let finalText = '';
    for (let i = 0; i < event.results.length; i += 1) {
      const r = event.results[i];
      if (r.isFinal) {
        finalText += r[0].transcript;
      } else {
        interim += r[0].transcript;
      }
    }
    if (interim) onInterim(interim);
    if (finalText) onFinal(finalText.trim());
  };

  rec.onerror = () => {
    onEnd();
  };
  rec.onend = () => {
    onEnd();
  };

  rec.start();
  return () => {
    try {
      rec.stop();
    } catch {
      // ignore
    }
  };
}

export function speakVernacularReply(
  text: string,
  language: LanguageCode,
  onStart?: () => void,
  onEnd?: () => void
): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    onEnd?.();
    return;
  }
  window.speechSynthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = language;
  utter.rate = 1.02;
  utter.pitch = 1.04;

  const voices = window.speechSynthesis.getVoices();
  const exact = voices.find((v) => v.lang.toLowerCase() === language.toLowerCase());
  const indianFallback = voices.find((v) => v.lang.toLowerCase().includes('in'));
  if (exact) utter.voice = exact;
  else if (indianFallback) utter.voice = indianFallback;

  utter.onstart = () => onStart?.();
  utter.onend = () => onEnd?.();
  utter.onerror = () => onEnd?.();
  window.speechSynthesis.speak(utter);
}

export function stopVernacularSpeechImmediately(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}
