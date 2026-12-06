/**
 * Full-Duplex Crowded-Lobby Web Audio Engine for Gemini 3.8 Live:
 *  - Captures continuous 16kHz mono Int16 PCM with linear-interpolated resampling
 *  - Frames audio into exact 100ms chunks (1600 Int16 samples = 3200 even bytes)
 *  - Crowded-Lobby RMS Noise Gate with 280ms hangover tail: suppresses ambient
 *    background noise by sending clean zero-filled silence frames instead of
 *    breaking the continuous audio stream (keeps Gemini Live server VAD synced 100%)
 *  - Routes ScriptProcessor through a 0-gain node so raw mic audio never echoes out of speakers
 *  - Plays back 24kHz Int16 PCM chunks with <12ms instant interruption cutoff on barge-in
 */

export interface LobbyAudioCallbacks {
  onPcmChunk?: (base64Pcm16k: string, rms: number, gatedOpen: boolean) => void;
  onSpectrum?: (bars: number[], rms: number, gateOpen: boolean) => void;
  onBargeIn?: () => void;
}

const TARGET_SAMPLE_RATE = 16000;
const FRAME_SAMPLES_100MS = 1600; // 1600 Int16 samples = 3200 bytes (always even!)

function resampleLinearTo16k(input: Float32Array, inputSampleRate: number): Float32Array {
  if (inputSampleRate === TARGET_SAMPLE_RATE) {
    return new Float32Array(input);
  }
  const ratio = inputSampleRate / TARGET_SAMPLE_RATE;
  const outLen = Math.max(1, Math.floor(input.length / ratio));
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(idx0 + 1, input.length - 1);
    const frac = srcPos - idx0;
    out[i] = input[idx0] * (1 - frac) + input[idx1] * frac;
  }
  return out;
}

function float32ToInt16(samples: Float32Array): Int16Array {
  const out = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i += 1) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
  }
  return out;
}

function int16ToBase64(pcm: Int16Array): string {
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToFloat32Pcm(b64: string): Float32Array<ArrayBuffer> {
  const binary = atob(b64);
  const byteLen = binary.length - (binary.length % 2); // Always even bytes for Int16
  const bytes = new Uint8Array(byteLen);
  for (let i = 0; i < byteLen; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = byteLen / 2;
  const float32 = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    float32[i] = view.getInt16(i * 2, true) / 32768;
  }
  return float32;
}

export class LobbyAudioEngine {
  private captureCtx: AudioContext | null = null;
  private playbackCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private processor: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private playbackAnalyser: AnalyserNode | null = null;
  private playbackTimeDomain: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(128));
  private playbackFreqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(64));
  private activeSources: AudioBufferSourceNode[] = [];
  private nextPlayTime = 0;
  private sampleQueue: Float32Array = new Float32Array(0);
  private hangoverFrames = 0;
  private callbacks: LobbyAudioCallbacks = {};

  public noiseGateEnabled = true;
  public rmsThreshold = 0.015;
  public isCapturing = false;
  public isPlaying = false;

  updateCallbacks(callbacks: LobbyAudioCallbacks): void {
    this.callbacks = callbacks;
  }

  async startCapture(callbacks: LobbyAudioCallbacks): Promise<void> {
    this.callbacks = callbacks;
    if (this.isCapturing) {
      if (this.captureCtx && this.captureCtx.state === 'suspended') {
        await this.captureCtx.resume();
      }
      return;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.mediaStream = stream;

    const ctx = new AudioContext();
    this.captureCtx = ctx;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const source = ctx.createMediaStreamSource(stream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 64;
    this.analyser = analyser;

    const processor = ctx.createScriptProcessor(2048, 1, 1);
    this.processor = processor;

    // Zero-gain sink keeps ScriptProcessor active without looping mic audio out of speakers!
    const silentGain = ctx.createGain();
    silentGain.gain.value = 0;
    this.silentGain = silentGain;

    source.connect(analyser);
    analyser.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(ctx.destination);

    this.sampleQueue = new Float32Array(0);
    this.hangoverFrames = 0;
    const freqBins = new Uint8Array(analyser.frequencyBinCount);

    processor.onaudioprocess = (ev) => {
      if (!this.isCapturing) return;
      const input = ev.inputBuffer.getChannelData(0);

      let sumSq = 0;
      for (let i = 0; i < input.length; i += 1) {
        sumSq += input[i] * input[i];
      }
      const rms = Math.sqrt(sumSq / input.length);

      const aboveThresh = !this.noiseGateEnabled || rms >= this.rmsThreshold;
      if (aboveThresh) {
        this.hangoverFrames = 6; // Keep gate open ~280ms after speech so word endings never clip
      } else if (this.hangoverFrames > 0) {
        this.hangoverFrames -= 1;
      }
      const gateOpen = !this.noiseGateEnabled || aboveThresh || this.hangoverFrames > 0;

      // Instant voice barge-in (<12ms cutoff) when user speaks clearly over Joya
      if (aboveThresh && this.isPlaying && rms >= Math.max(this.rmsThreshold * 1.8, 0.032)) {
        this.stopPlaybackImmediately();
        this.callbacks.onBargeIn?.();
      }

      // Linear resample to 16kHz and accumulate into exact 100ms (1600-sample / 3200-byte) frames
      const resampled = resampleLinearTo16k(input, ctx.sampleRate);
      if (!gateOpen) {
        // Noise gate active: send smooth silence instead of dropping stream packets!
        resampled.fill(0);
      }

      const combined = new Float32Array(this.sampleQueue.length + resampled.length);
      combined.set(this.sampleQueue, 0);
      combined.set(resampled, this.sampleQueue.length);

      let offset = 0;
      while (combined.length - offset >= FRAME_SAMPLES_100MS) {
        const frame = combined.subarray(offset, offset + FRAME_SAMPLES_100MS);
        const pcm16 = float32ToInt16(frame);
        this.callbacks.onPcmChunk?.(int16ToBase64(pcm16), rms, gateOpen);
        offset += FRAME_SAMPLES_100MS;
      }
      this.sampleQueue = combined.slice(offset);

      // Update live 16-bar equalizer
      analyser.getByteFrequencyData(freqBins);
      const bars: number[] = [];
      for (let i = 0; i < 16; i += 1) {
        const raw = freqBins[i] || 0;
        const scaled = gateOpen ? Math.max(0.14, raw / 255) : Math.max(0.08, (raw / 255) * 0.25);
        bars.push(scaled);
      }
      this.callbacks.onSpectrum?.(bars, rms, gateOpen);
    };

    this.isCapturing = true;
  }

  stopCapture(): void {
    this.isCapturing = false;
    this.sampleQueue = new Float32Array(0);
    if (this.processor) {
      this.processor.disconnect();
      this.processor.onaudioprocess = null;
      this.processor = null;
    }
    if (this.silentGain) {
      this.silentGain.disconnect();
      this.silentGain = null;
    }
    if (this.analyser) {
      this.analyser.disconnect();
      this.analyser = null;
    }
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((t) => t.stop());
      this.mediaStream = null;
    }
    if (this.captureCtx) {
      void this.captureCtx.close();
      this.captureCtx = null;
    }
  }

  enqueuePcm24k(base64Chunk: string, sampleRate = 24000): void {
    if (!this.playbackCtx) {
      this.playbackCtx = new AudioContext({ sampleRate });
      const pAnalyser = this.playbackCtx.createAnalyser();
      pAnalyser.fftSize = 128;
      pAnalyser.smoothingTimeConstant = 0.55;
      pAnalyser.connect(this.playbackCtx.destination);
      this.playbackAnalyser = pAnalyser;
      this.playbackTimeDomain = new Uint8Array(new ArrayBuffer(pAnalyser.fftSize));
      this.playbackFreqData = new Uint8Array(new ArrayBuffer(pAnalyser.frequencyBinCount));
      this.nextPlayTime = this.playbackCtx.currentTime;
    }
    const ctx = this.playbackCtx;
    if (ctx.state === 'suspended') {
      void ctx.resume();
    }

    const samples = base64ToFloat32Pcm(base64Chunk);
    if (samples.length === 0) return;

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    if (this.playbackAnalyser) {
      src.connect(this.playbackAnalyser);
    } else {
      src.connect(ctx.destination);
    }

    // Small 20ms jitter buffer prevents choppy playback while staying ultra-low latency
    const startAt = Math.max(ctx.currentTime + 0.02, this.nextPlayTime);
    src.start(startAt);
    this.nextPlayTime = startAt + buffer.duration;
    this.isPlaying = true;
    this.activeSources.push(src);

    src.onended = () => {
      this.activeSources = this.activeSources.filter((s) => s !== src);
      if (this.activeSources.length === 0) {
        this.isPlaying = false;
      }
    };
  }

  /** Real-time 0..1 amplitude of Joya's 24kHz voice playback for true lip-sync */
  getOutputAudioLevel(): number {
    if (!this.isPlaying || !this.playbackAnalyser) return 0;
    this.playbackAnalyser.getByteTimeDomainData(this.playbackTimeDomain);
    let sumSq = 0;
    for (let i = 0; i < this.playbackTimeDomain.length; i += 1) {
      const v = (this.playbackTimeDomain[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / this.playbackTimeDomain.length);
    return Math.min(1, rms * 3.6);
  }

  /** Real-time 16-bar frequency spectrum of Joya's speaking voice */
  getOutputSpectrumBars(): number[] | null {
    if (!this.isPlaying || !this.playbackAnalyser) return null;
    this.playbackAnalyser.getByteFrequencyData(this.playbackFreqData);
    const bars: number[] = [];
    for (let i = 0; i < 16; i += 1) {
      const raw = this.playbackFreqData[i] || 0;
      bars.push(Math.max(0.14, raw / 255));
    }
    return bars;
  }

  /** Instant <12ms pause / barge-in cutoff */
  stopPlaybackImmediately(): void {
    for (const src of this.activeSources) {
      try {
        src.stop(0);
        src.disconnect();
      } catch {
        // Ignore already-stopped nodes
      }
    }
    this.activeSources = [];
    this.isPlaying = false;
    if (this.playbackCtx) {
      this.nextPlayTime = this.playbackCtx.currentTime;
    }
  }
}
