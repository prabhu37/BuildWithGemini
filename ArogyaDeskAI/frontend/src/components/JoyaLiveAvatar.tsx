import React, { useEffect, useState } from 'react';
import { Mic, MicOff } from 'lucide-react';

interface JoyaLiveAvatarProps {
  micActive: boolean;
  isSpeaking: boolean;
  deskPaused: boolean;
  getOutputLevel: () => number;
  onClick: () => void;
}

/**
 * Real-time Audio-Reactive Live Avatar for Joya (City Multi-Specialty Hospital AI Receptionist).
 * Features:
 *  - True 60 FPS voice-amplitude lip-sync driven by Gemini 3.8 Live 24kHz PCM playback
 *  - Natural eye blinking, subtle head breathing & attentive tilt while listening
 *  - Voice-reactive glowing concentric rings (emerald = listening, cyan/blue = speaking)
 */
export const JoyaLiveAvatar: React.FC<JoyaLiveAvatarProps> = ({
  micActive,
  isSpeaking,
  deskPaused,
  getOutputLevel,
  onClick,
}) => {
  const [mouthOpen, setMouthOpen] = useState(0);
  const [mouthWidth, setMouthWidth] = useState(1);
  const [isBlinking, setIsBlinking] = useState(false);
  const [headBob, setHeadBob] = useState(0);
  const [headTilt, setHeadTilt] = useState(0);

  // Natural automatic eye blinks every 3–5 seconds
  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) return;

    let blinkTimeout: number;
    let openTimeout: number;
    const scheduleBlink = () => {
      const delay = 2800 + Math.random() * 2400;
      blinkTimeout = window.setTimeout(() => {
        setIsBlinking(true);
        openTimeout = window.setTimeout(() => {
          setIsBlinking(false);
          scheduleBlink();
        }, 135);
      }, delay);
    };
    scheduleBlink();
    return () => {
      window.clearTimeout(blinkTimeout);
      window.clearTimeout(openTimeout);
    };
  }, []);

  // Smooth 60 FPS audio-reactive lip-sync + gentle breathing / expressive head tilt
  useEffect(() => {
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      setMouthOpen(0);
      setHeadBob(0);
      setHeadTilt(0);
      return;
    }

    let rafId = 0;
    let smoothedLevel = 0;
    const startTs = performance.now();

    const tick = (now: number) => {
      const t = (now - startTs) / 1000;
      let targetLevel = 0;

      if (!deskPaused) {
        const liveAudio = getOutputLevel();
        if (liveAudio > 0.015) {
          targetLevel = liveAudio;
        } else if (isSpeaking) {
          // Smooth synthetic speech cadence during browser TTS fallback or tiny audio gaps
          targetLevel =
            0.22 +
            0.35 * Math.abs(Math.sin(t * 9.2)) +
            0.22 * Math.abs(Math.sin(t * 14.7 + 0.8));
        }
      }

      smoothedLevel = smoothedLevel * 0.62 + targetLevel * 0.38;
      setMouthOpen(smoothedLevel);
      setMouthWidth(1 - smoothedLevel * 0.14 + Math.sin(t * 7.5) * smoothedLevel * 0.08);
      setHeadBob(Math.sin(t * 1.65) * 1.8);
      setHeadTilt(
        isSpeaking && !deskPaused
          ? Math.sin(t * 2.1) * 1.9
          : micActive
          ? Math.sin(t * 1.1) * 1.2
          : Math.sin(t * 0.7) * 0.6
      );

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [deskPaused, getOutputLevel, isSpeaking, micActive]);

  const speakingActive = !deskPaused && (isSpeaking || mouthOpen > 0.06);
  const auraScale = 1 + mouthOpen * 0.11;
  const mouthRy = Math.max(1.2, mouthOpen * 9.5);
  const mouthRx = 11.5 * mouthWidth;

  return (
    <div className="joya-avatar-wrapper">
      <button
        type="button"
        className={`joya-avatar-stage-btn ${micActive ? 'is-active' : ''} ${
          speakingActive ? 'is-speaking' : ''
        }`}
        onClick={onClick}
        aria-label={micActive ? 'End live voice session with Joya' : 'Start live voice session with Joya'}
      >
        {/* Outer Audio-Reactive Rings */}
        <span
          className="joya-halo joya-halo-outer"
          style={{ transform: `scale(${auraScale + 0.06})` }}
          aria-hidden="true"
        />
        <span
          className="joya-halo joya-halo-inner"
          style={{ transform: `scale(${auraScale})` }}
          aria-hidden="true"
        />

        {/* Illustrated High-Craft Receptionist Avatar Portrait */}
        <div className="joya-portrait-circle">
          <svg
            viewBox="0 0 220 220"
            className="joya-avatar-svg"
            role="img"
            aria-label="Joya AI Hospital Receptionist Live Avatar"
          >
            <defs>
              <radialGradient id="joyaBgGrad" cx="50%" cy="38%" r="65%">
                <stop offset="0%" stopColor={speakingActive ? '#1e4e8c' : '#163b69'} />
                <stop offset="68%" stopColor="#0d2544" />
                <stop offset="100%" stopColor="#08182e" />
              </radialGradient>
              <linearGradient id="joyaSkinGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#f3c6a5" />
                <stop offset="100%" stopColor="#e2a882" />
              </linearGradient>
              <linearGradient id="joyaCoatGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                <stop offset="0%" stopColor="#ffffff" />
                <stop offset="100%" stopColor="#dbeafe" />
              </linearGradient>
              <linearGradient id="joyaScrubGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#2563eb" />
                <stop offset="100%" stopColor="#1d4ed8" />
              </linearGradient>
              <linearGradient id="joyaHairGrad" x1="0%" y1="0%" x2="0%" y2="100%">
                <stop offset="0%" stopColor="#1e1b2e" />
                <stop offset="100%" stopColor="#0f101a" />
              </linearGradient>
              <clipPath id="joyaCircleClip">
                <circle cx="110" cy="110" r="104" />
              </clipPath>
            </defs>

            <g clipPath="url(#joyaCircleClip)">
              {/* Portrait Backdrop */}
              <rect x="0" y="0" width="220" height="220" fill="url(#joyaBgGrad)" />

              {/* Soft Clinical Ambient Glow Behind Head */}
              <circle
                cx="110"
                cy="98"
                r={58 + mouthOpen * 12}
                fill={speakingActive ? 'rgba(56, 189, 248, 0.24)' : 'rgba(56, 189, 248, 0.12)'}
              />

              {/* Shoulders, Scrubs & Crisp Clinical White Coat */}
              <g transform={`translate(0, ${headBob * 0.45})`}>
                {/* Inner Clinical Blue Top */}
                <path
                  d="M44 224 C48 168 74 152 110 152 C146 152 172 168 176 224 Z"
                  fill="url(#joyaScrubGrad)"
                />
                {/* Crisp White Hospital Coat Lapels */}
                <path
                  d="M36 224 C40 172 64 156 90 153 L105 196 L94 224 Z"
                  fill="url(#joyaCoatGrad)"
                />
                <path
                  d="M184 224 C180 172 156 156 130 153 L115 196 L126 224 Z"
                  fill="url(#joyaCoatGrad)"
                />
                {/* Subtle Collar Accent */}
                <path
                  d="M90 153 L110 184 L130 153"
                  fill="none"
                  stroke="#93c5fd"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                {/* Hospital ID Badge on Left Coat */}
                <rect x="136" y="180" width="24" height="16" rx="3" fill="#eff6ff" stroke="#93c5fd" strokeWidth="1.2" />
                <rect x="140" y="184" width="6" height="6" rx="1.2" fill="#1d6ef5" />
                <line x1="149" y1="186" x2="157" y2="186" stroke="#64748b" strokeWidth="1.5" strokeLinecap="round" />
                <line x1="149" y1="190" x2="155" y2="190" stroke="#94a3b8" strokeWidth="1.4" strokeLinecap="round" />

                {/* Neck */}
                <path d="M97 136 L97 159 C97 166 123 166 123 159 L123 136 Z" fill="#dda17b" />
                <ellipse cx="110" cy="144" rx="14" ry="6" fill="rgba(120, 62, 34, 0.16)" />
              </g>

              {/* Animated Head, Hair, Eyes, Headset & Real-Time Lip-Sync Mouth */}
              <g transform={`translate(0, ${headBob}) rotate(${headTilt} 110 106)`}>
                {/* Back Hair */}
                <path
                  d="M66 94 C62 56 80 34 110 34 C140 34 158 56 154 94 C156 124 148 150 138 158 C126 146 94 146 82 158 C72 150 64 124 66 94 Z"
                  fill="url(#joyaHairGrad)"
                />

                {/* Headset Overhead Band */}
                <path
                  d="M67 98 C67 55 86 38 110 38 C134 38 153 55 153 98"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="4"
                  strokeLinecap="round"
                />

                {/* Ears */}
                <ellipse cx="72" cy="104" rx="6.5" ry="10" fill="#e5ab86" />
                <ellipse cx="148" cy="104" rx="6.5" ry="10" fill="#e5ab86" />

                {/* Headset Earcup (Left Side) */}
                <rect x="64" y="94" width="11" height="22" rx="5.5" fill="#0f2942" stroke="#38bdf8" strokeWidth="1.8" />
                <circle
                  cx="69.5"
                  cy="105"
                  r="2.4"
                  fill={speakingActive ? '#38bdf8' : micActive ? '#4ade80' : '#94a3b8'}
                />

                {/* Face Oval */}
                <path
                  d="M75 94 C75 65 90 50 110 50 C130 50 145 65 145 94 C145 123 130 144 110 144 C90 144 75 123 75 94 Z"
                  fill="url(#joyaSkinGrad)"
                />

                {/* Soft Warm Cheek Blush */}
                <ellipse cx="87" cy="112" rx="8" ry="4.5" fill="rgba(239, 108, 108, 0.17)" />
                <ellipse cx="133" cy="112" rx="8" ry="4.5" fill="rgba(239, 108, 108, 0.17)" />

                {/* Front Hair Framing / Side Sweep */}
                <path
                  d="M72 90 C73 56 91 44 112 44 C132 44 147 58 148 90 C142 74 132 63 117 59 C103 66 85 71 72 90 Z"
                  fill="url(#joyaHairGrad)"
                />

                {/* Subtle Traditional Small Bindi */}
                <circle cx="110" cy="83.5" r="2" fill="#be123c" />

                {/* Expressive Eyebrows */}
                <path
                  d={micActive ? 'M84 85 Q93 80.5 101 84' : 'M84 86.5 Q93 82.5 101 85.5'}
                  fill="none"
                  stroke="#1f1a28"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />
                <path
                  d={micActive ? 'M119 84 Q127 80.5 136 85' : 'M119 85.5 Q127 82.5 136 86.5'}
                  fill="none"
                  stroke="#1f1a28"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                />

                {/* Eyes (Blink smoothly every few seconds) */}
                {isBlinking ? (
                  <>
                    <path d="M86 96 Q93 100 100 96" fill="none" stroke="#1f1a28" strokeWidth="2.4" strokeLinecap="round" />
                    <path d="M120 96 Q127 100 134 96" fill="none" stroke="#1f1a28" strokeWidth="2.4" strokeLinecap="round" />
                  </>
                ) : (
                  <>
                    {/* Left Eye */}
                    <ellipse cx="93" cy="96" rx="6.4" ry="5.4" fill="#ffffff" />
                    <circle cx="93.5" cy="96.2" r="3.6" fill="#231815" />
                    <circle cx="95" cy="94.7" r="1.2" fill="#ffffff" />
                    <path d="M86 94.2 Q93 89.2 100 94.5" fill="none" stroke="#1a1420" strokeWidth="2" strokeLinecap="round" />

                    {/* Right Eye */}
                    <ellipse cx="127" cy="96" rx="6.4" ry="5.4" fill="#ffffff" />
                    <circle cx="126.5" cy="96.2" r="3.6" fill="#231815" />
                    <circle cx="128" cy="94.7" r="1.2" fill="#ffffff" />
                    <path d="M120 94.5 Q127 89.2 134 94.2" fill="none" stroke="#1a1420" strokeWidth="2" strokeLinecap="round" />
                  </>
                )}

                {/* Soft Nose */}
                <path
                  d="M110 98 Q112.5 106 109.5 110.5 Q107.5 111.5 106.5 110"
                  fill="none"
                  stroke="rgba(138, 82, 52, 0.55)"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                />

                {/* Real-Time Audio-Driven Lip-Sync Mouth */}
                {mouthOpen > 0.08 ? (
                  <g>
                    {/* Open Speaking Mouth */}
                    <ellipse
                      cx="110"
                      cy={122.5 + mouthOpen * 1.6}
                      rx={mouthRx}
                      ry={mouthRy}
                      fill="#7f1d2d"
                      stroke="#b94a58"
                      strokeWidth="1.6"
                    />
                    {/* Upper Teeth Hint */}
                    {mouthRy > 3.2 && (
                      <path
                        d={`M${110 - mouthRx * 0.65} ${122.5 + mouthOpen * 1.6 - mouthRy * 0.52} Q110 ${
                          122.5 + mouthOpen * 1.6 - mouthRy * 0.2
                        } ${110 + mouthRx * 0.65} ${122.5 + mouthOpen * 1.6 - mouthRy * 0.52}`}
                        fill="#fff7f7"
                      />
                    )}
                    {/* Subtle Tongue */}
                    {mouthRy > 4.6 && (
                      <ellipse
                        cx="110"
                        cy={122.5 + mouthOpen * 1.6 + mouthRy * 0.45}
                        rx={mouthRx * 0.52}
                        ry={mouthRy * 0.34}
                        fill="#d96b78"
                      />
                    )}
                  </g>
                ) : (
                  /* Warm Friendly Reception Smile */
                  <path
                    d="M98 121.5 Q110 130.5 122 121.5"
                    fill="none"
                    stroke="#a83e4d"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                )}

                {/* Wireless Headset Boom Mic */}
                <path
                  d="M69 112 Q78 126 96 127"
                  fill="none"
                  stroke="#38bdf8"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                />
                <ellipse
                  cx="97.5"
                  cy="127"
                  rx="3.6"
                  ry="2.3"
                  fill={micActive ? '#4ade80' : '#0f2942'}
                  stroke="#38bdf8"
                  strokeWidth="1.2"
                />
              </g>
            </g>
          </svg>
        </div>

        {/* Bottom-Right Live Mic Status Badge on Avatar */}
        <span className={`joya-mic-badge ${micActive ? 'live' : ''}`} aria-hidden="true">
          {micActive ? <Mic size={14} /> : <MicOff size={14} />}
        </span>
      </button>

      <div className="joya-avatar-caption">
        <span className="joya-name-pill">Joya &middot; AI Receptionist</span>
      </div>
    </div>
  );
};
