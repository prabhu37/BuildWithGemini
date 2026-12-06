import React, { useEffect, useRef } from 'react';
import { Mic, MicOff, Pause, PhoneCall, ShieldCheck, Volume2 } from 'lucide-react';

interface AvatarStageProps {
  languageShort: string;
  micActive: boolean;
  deskPaused: boolean;
  isSpeaking: boolean;
  isListening: boolean;
  noiseGateOn: boolean;
  rmsLevel: number;
  rmsThreshold: number;
  spectrumBars: number[];
  liveMode: 'gemini_live' | 'local_demo';
  lipSyncLatencyMs: number;
  onToggleMic: () => void;
  onToggleNoiseGate: () => void;
  onChangeThreshold: (val: number) => void;
  onPauseDesk: () => void;
  onCallFrontStaff: () => void;
}

export const AvatarStage: React.FC<AvatarStageProps> = ({
  languageShort,
  micActive,
  deskPaused,
  isSpeaking,
  isListening,
  noiseGateOn,
  rmsLevel,
  rmsThreshold,
  spectrumBars,
  liveMode,
  lipSyncLatencyMs,
  onToggleMic,
  onToggleNoiseGate,
  onChangeThreshold,
  onPauseDesk,
  onCallFrontStaff,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // Smooth 24+ FPS HTML5 Canvas Avatar Stage with glowing concentric rings & voice-reactive aura
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let frameId = 0;
    let phase = 0;
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const draw = () => {
      const w = canvas.width;
      const h = canvas.height;
      const cx = w / 2;
      const cy = h / 2 + 4;

      ctx.clearRect(0, 0, w, h);

      // Deep hospital-tech radial backdrop
      const bg = ctx.createRadialGradient(cx, cy, 12, cx, cy, 140);
      bg.addColorStop(0, isSpeaking ? 'rgba(14, 165, 233, 0.34)' : 'rgba(14, 116, 144, 0.24)');
      bg.addColorStop(0.65, 'rgba(12, 34, 62, 0.78)');
      bg.addColorStop(1, 'rgba(7, 22, 43, 1)');
      ctx.fillStyle = bg;
      ctx.fillRect(0, 0, w, h);

      // Subtle holographic grid lines
      ctx.strokeStyle = 'rgba(56, 189, 248, 0.08)';
      ctx.lineWidth = 1;
      for (let x = 20; x < w; x += 28) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, h);
        ctx.stroke();
      }
      for (let y = 20; y < h; y += 28) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(w, y);
        ctx.stroke();
      }

      const energy = deskPaused
        ? 0
        : isSpeaking
          ? 0.65 + 0.35 * Math.abs(Math.sin(phase * 3.1))
          : Math.min(1, rmsLevel * 12);

      // 4 Concentric voice-reactive rings (matching Slide 6 mockup)
      const baseRadii = [86, 70, 56, 44];
      baseRadii.forEach((r, idx) => {
        const pulse = reducedMotion ? 0 : Math.sin(phase * (1.4 + idx * 0.35)) * (2.5 + energy * 5);
        ctx.beginPath();
        ctx.arc(cx, cy, r + pulse, 0, Math.PI * 2);
        ctx.strokeStyle =
          idx === 3
            ? 'rgba(125, 211, 252, 0.92)'
            : `rgba(56, 189, 248, ${0.22 + idx * 0.14 + energy * 0.2})`;
        ctx.lineWidth = idx === 3 ? 2.6 : 1.5;
        ctx.stroke();
      });

      // Central avatar inner disc
      const discGrad = ctx.createRadialGradient(cx, cy - 8, 6, cx, cy, 42);
      discGrad.addColorStop(0, '#1e4e79');
      discGrad.addColorStop(1, '#0d2b4b');
      ctx.beginPath();
      ctx.arc(cx, cy, 41, 0, Math.PI * 2);
      ctx.fillStyle = discGrad;
      ctx.fill();

      // Joya stylized silhouette + live headset & lip-sync indicator
      ctx.fillStyle = '#e0f2fe';
      // Head
      ctx.beginPath();
      ctx.arc(cx, cy - 9, 13.5, 0, Math.PI * 2);
      ctx.fill();

      // Shoulders
      ctx.beginPath();
      ctx.ellipse(cx, cy + 23, 24, 16, 0, Math.PI, Math.PI * 2);
      ctx.fill();

      // Animated lip-sync mouth wave when Joya speaks
      if (isSpeaking && !deskPaused) {
        const mouthH = 2.2 + Math.abs(Math.sin(phase * 6.5)) * 3.5;
        ctx.fillStyle = '#0ea5e9';
        ctx.beginPath();
        ctx.ellipse(cx, cy - 3.5, 4.8, mouthH, 0, 0, Math.PI * 2);
        ctx.fill();
      }

      // Headset arc
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(cx, cy - 10, 16, Math.PI * 1.05, Math.PI * 1.95);
      ctx.stroke();

      // Top-right medical cross badge (matching Slide 6)
      const bx = w - 34;
      const by = 14;
      ctx.fillStyle = '#0ea5a4';
      ctx.beginPath();
      ctx.roundRect(bx, by, 22, 22, 5);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(bx + 9, by + 4, 4, 14);
      ctx.fillRect(bx + 4, by + 9, 14, 4);

      if (!reducedMotion) {
        phase += 0.085;
        frameId = requestAnimationFrame(draw);
      }
    };

    draw();
    return () => cancelAnimationFrame(frameId);
  }, [deskPaused, isSpeaking, isListening, rmsLevel]);

  const rmsPct = Math.min(100, Math.round(rmsLevel * 900));
  const threshPct = Math.min(100, Math.round(rmsThreshold * 900));

  return (
    <section className="avatar-panel" aria-label="Joya Live AI Receptionist Avatar">
      <div className="avatar-top-pills">
        <span className={`pill-live ${deskPaused ? 'paused' : ''}`}>
          <span className="dot-pulse" />
          {deskPaused ? 'DESK PAUSED' : 'LIVE 24 FPS'}
        </span>
        <button
          type="button"
          className={`pill-gate ${noiseGateOn ? 'on' : 'off'}`}
          onClick={onToggleNoiseGate}
          title="Toggle Crowded-Lobby 16kHz PCM RMS Noise Gate"
        >
          <ShieldCheck size={12} />
          Lobby Noise Gate: {noiseGateOn ? 'ON' : 'OFF'}
        </button>
      </div>

      <div className="avatar-stage-frame">
        <canvas
          ref={canvasRef}
          width={290}
          height={210}
          className="avatar-canvas"
          aria-label="Joya Receptionist live 24 FPS visual stage"
        />
        <div className="avatar-telemetry-row">
          <span className="telemetry-chip">
            {liveMode === 'gemini_live' ? 'Gemini 3.8 Live PCM' : 'H.264 / AAC MSE'}
          </span>
          <span className="telemetry-chip accent">Lip-Sync &lt; {lipSyncLatencyMs}ms</span>
        </div>
      </div>

      <div className="avatar-identity">
        <div className="avatar-name">
          Joya — ArogyaDesk Receptionist ({languageShort})
        </div>
        <div className="avatar-substatus">
          {deskPaused ? (
            'Audio stream halted (<12ms cutoff)'
          ) : isSpeaking ? (
            <span className="speaking-indicator">
              <Volume2 size={13} /> Speaking verified booking aloud...
            </span>
          ) : isListening ? (
            'Listening — instant barge-in enabled (<300ms)'
          ) : (
            'Ready for walk-in patient voice or demo scenario'
          )}
        </div>
      </div>

      {/* 16-Bar Live Cyan Waveform Visualizer (Slide 6) */}
      <div className="waveform-row" aria-hidden="true">
        {spectrumBars.map((val, idx) => (
          <span
            key={idx}
            className={`wave-bar ${isSpeaking ? 'speaking' : isListening ? 'listening' : ''}`}
            style={{ height: `${Math.max(18, Math.round(val * 100))}%` }}
          />
        ))}
      </div>

      {/* Crowded-Lobby RMS Noise Gate Meter */}
      <div className="rms-meter-box">
        <div className="rms-label-row">
          <span>OPD Lobby Acoustic RMS</span>
          <span>Gate: {(rmsThreshold * 1000).toFixed(0)} mV</span>
        </div>
        <div className="rms-track">
          <div className="rms-fill" style={{ width: `${rmsPct}%` }} />
          {noiseGateOn && <div className="rms-marker" style={{ left: `${threshPct}%` }} />}
        </div>
        <input
          type="range"
          min="0.005"
          max="0.08"
          step="0.003"
          value={rmsThreshold}
          onChange={(e) => onChangeThreshold(parseFloat(e.target.value))}
          aria-label="Lobby RMS noise gate threshold"
          className="rms-slider"
        />
      </div>

      <button
        type="button"
        onClick={onToggleMic}
        className={`btn-mic-primary ${micActive ? 'active' : ''}`}
      >
        {micActive ? <Mic size={16} /> : <MicOff size={16} />}
        {micActive
          ? 'MIC ACTIVE: Patient Voice Barge-In Ready'
          : 'ACTIVATE MIC: Start Vernacular Voice Check-In'}
      </button>

      <div className="avatar-action-grid">
        <button type="button" onClick={onPauseDesk} className="btn-pause-desk">
          <Pause size={14} />
          {deskPaused ? 'RESUME DESK' : 'PAUSE DESK'}
        </button>
        <button type="button" onClick={onCallFrontStaff} className="btn-call-staff">
          <PhoneCall size={14} />
          CALL FRONT STAFF
        </button>
      </div>
    </section>
  );
};
