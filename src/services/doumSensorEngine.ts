import { autoBassEngine } from './autoBassEngine';
import {
  ensureNativeAudioPermission,
  createAndUnlockAudioContext,
} from '../utils/microphonePermission';

export type DoumSensorStatus = 'idle' | 'listening' | 'locked' | 'error';

export interface DoumSensorState {
  status: DoumSensorStatus;
  detectedBeats: number;
  targetBeats: number;
  lockedBpm: number | null;
  sensitivity: number; // 1..100
  liveLevel: number; // 0..100
  errorMessage: string | null;
}

type DoumSensorListener = (state: DoumSensorState) => void;

const SENSITIVITY_STORAGE_KEY = 'korg_doum_sensor_sensitivity_v1';
const TARGET_BEATS = 4;
const LOWPASS_HZ = 110;
const REFRACTORY_MS = 235;
const SEQUENCE_TIMEOUT_MS = 1700;
const MIN_INTERVAL_MS = 250; // ~240 BPM
const MAX_INTERVAL_MS = 1400; // ~43 BPM
const TEMPO_TOLERANCE_RATIO = 0.16;

function clampSensitivity(val: unknown): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return 65;
  return Math.max(10, Math.min(100, Math.round(n)));
}

class DoumSensorEngine {
  private status: DoumSensorStatus = 'idle';
  private detectedBeats: number = 0;
  private lockedBpm: number | null = null;
  private sensitivity: number = 65;
  private liveLevel: number = 0;
  private errorMessage: string | null = null;

  private audioCtx: AudioContext | null = null;
  private mediaStream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private floatBuf: Float32Array<ArrayBuffer> | null = null;
  private byteBuf: Uint8Array<ArrayBuffer> | null = null;
  private rafId: number | null = null;

  private noiseFloor: number = 0.008;
  private lastBeatPerfMs: number = 0;
  private wasAboveThreshold: boolean = false;
  private beatTimestamps: number[] = [];
  private lastUiLevelNotifyMs: number = 0;

  private listeners: Set<DoumSensorListener> = new Set();

  constructor() {
    try {
      const saved = localStorage.getItem(SENSITIVITY_STORAGE_KEY);
      if (saved !== null) {
        this.sensitivity = clampSensitivity(saved);
      }
    } catch {
      this.sensitivity = 65;
    }
  }

  public getState(): DoumSensorState {
    return {
      status: this.status,
      detectedBeats: this.detectedBeats,
      targetBeats: TARGET_BEATS,
      lockedBpm: this.lockedBpm,
      sensitivity: this.sensitivity,
      liveLevel: this.liveLevel,
      errorMessage: this.errorMessage,
    };
  }

  public subscribe(cb: DoumSensorListener): () => void {
    this.listeners.add(cb);
    cb(this.getState());
    return () => {
      this.listeners.delete(cb);
    };
  }

  private notify() {
    const snap = this.getState();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch (e) {
        console.error(e);
      }
    });
  }

  public setSensitivity(val: number) {
    this.sensitivity = clampSensitivity(val);
    try {
      localStorage.setItem(SENSITIVITY_STORAGE_KEY, String(this.sensitivity));
    } catch {}
    this.notify();
  }

  /**
   * Immediately stops every microphone track and closes the AudioContext
   * to release RAM and CPU/thermal load right after Beat 1 lock or manual stop.
   */
  private cleanupHardware() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }

    try {
      this.sourceNode?.disconnect();
    } catch {}
    try {
      this.filterNode?.disconnect();
    } catch {}
    try {
      this.analyserNode?.disconnect();
    } catch {}

    this.sourceNode = null;
    this.filterNode = null;
    this.analyserNode = null;
    this.floatBuf = null;
    this.byteBuf = null;

    if (this.mediaStream) {
      try {
        this.mediaStream.getTracks().forEach((track) => {
          try {
            track.stop();
          } catch {}
        });
      } catch {}
      this.mediaStream = null;
    }

    if (this.audioCtx) {
      const ctx = this.audioCtx;
      this.audioCtx = null;
      if (ctx.state !== 'closed') {
        void ctx.close().catch(() => {});
      }
    }

    this.liveLevel = 0;
  }

  public async toggle(): Promise<void> {
    if (this.status === 'listening') {
      this.stop();
      return;
    }
    await this.start();
  }

  public stop() {
    const wasListening = this.status === 'listening';
    this.cleanupHardware();
    this.beatTimestamps = [];
    this.wasAboveThreshold = false;
    if (wasListening || this.status === 'error') {
      this.status = 'idle';
      this.detectedBeats = 0;
      this.errorMessage = null;
      this.notify();
    }
  }

  public async start(): Promise<boolean> {
    this.cleanupHardware();

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.status = 'error';
      this.errorMessage = 'Microphone API unavailable in this browser';
      this.notify();
      return false;
    }

    const ctx = createAndUnlockAudioContext();
    if (!ctx) {
      this.status = 'error';
      this.errorMessage = 'Web AudioContext unavailable';
      this.notify();
      return false;
    }

    this.audioCtx = ctx;
    this.status = 'listening';
    this.detectedBeats = 0;
    this.lockedBpm = null;
    this.errorMessage = null;
    this.beatTimestamps = [];
    this.noiseFloor = 0.008;
    this.lastBeatPerfMs = 0;
    this.wasAboveThreshold = false;
    this.liveLevel = 0;
    this.notify();

    try {
      const nativeGranted = await ensureNativeAudioPermission();
      if (!nativeGranted || this.status !== 'listening') {
        this.cleanupHardware();
        if (this.status === 'listening') {
          this.status = 'error';
          this.errorMessage = 'Microphone permission denied';
          this.notify();
        }
        return false;
      }

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }

      // Guard if user pressed Stop while permission prompt was open
      if (this.status !== 'listening') {
        stream.getTracks().forEach((track) => track.stop());
        this.cleanupHardware();
        return false;
      }

      if (ctx.state === 'suspended') {
        await ctx.resume().catch(() => {});
      }

      const source = ctx.createMediaStreamSource(stream);
      const lowpass = ctx.createBiquadFilter();
      lowpass.type = 'lowpass';
      lowpass.frequency.setValueAtTime(LOWPASS_HZ, ctx.currentTime);
      lowpass.Q.setValueAtTime(1.4, ctx.currentTime);

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.2;

      source.connect(lowpass);
      lowpass.connect(analyser);

      this.mediaStream = stream;
      this.audioCtx = ctx;
      this.sourceNode = source;
      this.filterNode = lowpass;
      this.analyserNode = analyser;
      this.floatBuf = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));
      this.byteBuf = new Uint8Array(new ArrayBuffer(analyser.fftSize));

      this.scheduleAnalysisFrame();
      return true;
    } catch (err) {
      this.cleanupHardware();
      this.status = 'error';
      const rawMsg = err instanceof Error ? err.message : 'Microphone permission denied';
      this.errorMessage = rawMsg;
      this.notify();
      return false;
    }
  }

  private scheduleAnalysisFrame() {
    if (this.status !== 'listening' || !this.analyserNode) return;

    this.rafId = requestAnimationFrame(() => {
      this.processAudioFrame();
    });
  }

  private processAudioFrame() {
    if (this.status !== 'listening' || !this.analyserNode) return;

    const analyser = this.analyserNode;
    let sumSq = 0;
    let peak = 0;

    if (this.floatBuf && typeof analyser.getFloatTimeDomainData === 'function') {
      analyser.getFloatTimeDomainData(this.floatBuf);
      for (let i = 0; i < this.floatBuf.length; i++) {
        const s = Math.abs(this.floatBuf[i]);
        if (s > peak) peak = s;
        sumSq += s * s;
      }
    } else if (this.byteBuf) {
      analyser.getByteTimeDomainData(this.byteBuf);
      for (let i = 0; i < this.byteBuf.length; i++) {
        const s = Math.abs((this.byteBuf[i] - 128) / 128);
        if (s > peak) peak = s;
        sumSq += s * s;
      }
    }

    const len = this.floatBuf?.length || this.byteBuf?.length || 1024;
    const rms = Math.sqrt(sumSq / len);

    // Sensitivity 10..100 -> higher sensitivity = lower threshold multiplier & floor
    const sensNorm = this.sensitivity / 100;
    const minPeakThreshold = 0.025 + (1 - sensNorm) * 0.14;
    const adaptivePeakThreshold = Math.max(
      minPeakThreshold,
      this.noiseFloor * (3.6 - sensNorm * 1.5)
    );

    const isAbove = peak >= adaptivePeakThreshold && rms >= adaptivePeakThreshold * 0.35;
    if (!isAbove) {
      this.noiseFloor = this.noiseFloor * 0.95 + peak * 0.05;
    }

    const now = performance.now();
    const scaledLevel = Math.min(100, Math.round((peak / Math.max(0.05, adaptivePeakThreshold * 1.6)) * 100));
    this.liveLevel = scaledLevel;

    let shouldNotify = false;

    if (isAbove && !this.wasAboveThreshold && now - this.lastBeatPerfMs >= REFRACTORY_MS) {
      this.lastBeatPerfMs = now;
      this.wasAboveThreshold = true;
      const locked = this.registerDoumBeat(now);
      if (locked) {
        return; // Hardware already stopped & state notified
      }
      shouldNotify = true;
    } else if (!isAbove && peak < adaptivePeakThreshold * 0.6) {
      this.wasAboveThreshold = false;
    }

    if (shouldNotify || now - this.lastUiLevelNotifyMs >= 90) {
      this.lastUiLevelNotifyMs = now;
      this.notify();
    }

    this.scheduleAnalysisFrame();
  }

  private registerDoumBeat(nowPerfMs: number): boolean {
    if (
      this.beatTimestamps.length > 0 &&
      nowPerfMs - this.beatTimestamps[this.beatTimestamps.length - 1] > SEQUENCE_TIMEOUT_MS
    ) {
      this.beatTimestamps = [nowPerfMs];
    } else {
      this.beatTimestamps.push(nowPerfMs);
      if (this.beatTimestamps.length > TARGET_BEATS) {
        this.beatTimestamps = this.beatTimestamps.slice(-TARGET_BEATS);
      }
    }

    this.detectedBeats = this.beatTimestamps.length;

    if (this.beatTimestamps.length >= TARGET_BEATS) {
      const [t0, t1, t2, t3] = this.beatTimestamps;
      const intervals = [t1 - t0, t2 - t1, t3 - t2];
      const avgInterval = (intervals[0] + intervals[1] + intervals[2]) / 3;

      const allInRange = intervals.every(
        (iv) => iv >= MIN_INTERVAL_MS && iv <= MAX_INTERVAL_MS
      );
      const allSteady = intervals.every(
        (iv) => Math.abs(iv - avgInterval) <= avgInterval * TEMPO_TOLERANCE_RATIO
      );

      if (allInRange && allSteady) {
        const detectedBpm = Math.max(40, Math.min(240, Math.round(60000 / avgInterval)));
        this.completeCycleLock(detectedBpm);
        return true;
      }

      // If jittery hit broke regularity, keep recent hits to re-converge quickly
      this.beatTimestamps = this.beatTimestamps.slice(1);
      this.detectedBeats = this.beatTimestamps.length;
    }

    return false;
  }

  private completeCycleLock(detectedBpm: number) {
    // 1. Apply BPM & Beat 1 Lock immediately to AutoBassEngine
    autoBassEngine.setBpm(detectedBpm);
    if (autoBassEngine.getState().hasLoop) {
      autoBassEngine.syncToBeatOne();
    }

    // 2. Immediately stop microphone stream & close AudioContext to free RAM & CPU
    this.cleanupHardware();

    this.status = 'locked';
    this.lockedBpm = detectedBpm;
    this.detectedBeats = TARGET_BEATS;
    this.errorMessage = null;
    this.beatTimestamps = [];
    this.wasAboveThreshold = false;
    this.notify();
  }
}

export const doumSensorEngine = new DoumSensorEngine();
