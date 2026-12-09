/**
 * Taptic Sound Engine (Web Audio API Offline Synthesizer)
 * Produces an ultra-crisp, zero-latency iPhone Taptic / Korg Pa5X touchscreen click
 * without any external audio assets. Persists mute state in localStorage.
 */

const TAPTIC_STORAGE_KEY = 'korg_taptic_sound_enabled';

class TapticSoundEngine {
  private ctx: AudioContext | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private enabled: boolean;
  private pureMidiZeroAudio: boolean = true;
  private listeners: Set<(enabled: boolean) => void> = new Set();
  private lastClickMs = 0;

  constructor() {
    this.enabled = this.loadPreference();
  }

  public setPureMidiZeroAudio(pure: boolean): void {
    this.pureMidiZeroAudio = Boolean(pure);
    if (this.pureMidiZeroAudio) {
      this.shutdownAudioContext();
    }
  }

  public shutdownAudioContext(): void {
    this.noiseBuffer = null;
    if (this.ctx) {
      try {
        void this.ctx.close().catch(() => {});
      } catch {}
      this.ctx = null;
    }
  }

  private loadPreference(): boolean {
    try {
      const raw = localStorage.getItem(TAPTIC_STORAGE_KEY);
      if (raw === 'false' || raw === '0') return false;
      return true;
    } catch {
      return true;
    }
  }

  public isEnabled(): boolean {
    return this.enabled;
  }

  public setEnabled(next: boolean): void {
    const normalized = Boolean(next);
    if (this.enabled === normalized) return;
    this.enabled = normalized;
    try {
      localStorage.setItem(TAPTIC_STORAGE_KEY, String(normalized));
    } catch {}
    this.listeners.forEach((cb) => {
      try {
        cb(this.enabled);
      } catch {}
    });
    if (normalized) {
      this.playClick();
    }
  }

  public toggle(): boolean {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  public subscribe(cb: (enabled: boolean) => void): () => void {
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined' || this.pureMidiZeroAudio) return null;
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      try {
        this.ctx = new Ctx({ latencyHint: 'interactive' });
      } catch {
        try {
          this.ctx = new Ctx();
        } catch {
          return null;
        }
      }
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume().catch(() => {});
    }
    if (!this.noiseBuffer && this.ctx) {
      const length = Math.max(128, Math.floor(this.ctx.sampleRate * 0.014));
      const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < length; i++) {
        // Exponentially shaped crisp micro-impulse
        const env = Math.pow(1 - i / length, 2.8);
        data[i] = (Math.random() * 2 - 1) * env;
      }
      this.noiseBuffer = buffer;
    }
    return this.ctx;
  }

  public playClick(): void {
    if (this.pureMidiZeroAudio || !this.enabled) return;
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    // Guard against duplicate synthetic/touch fires within 18ms
    if (nowMs - this.lastClickMs < 18) return;
    this.lastClickMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    try {
      const t = ctx.currentTime;

      // 1. Crisp tactile upper click (bandpassed micro-impulse ~2.1 kHz)
      if (this.noiseBuffer) {
        const noise = ctx.createBufferSource();
        noise.buffer = this.noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.setValueAtTime(2150, t);
        filter.Q.setValueAtTime(2.4, t);

        const gain = ctx.createGain();
        gain.gain.setValueAtTime(0.11, t);
        gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.013);

        noise.connect(filter);
        filter.connect(gain);
        gain.connect(ctx.destination);
        noise.start(t);
        noise.stop(t + 0.014);
      }

      // 2. Subtle iPhone Taptic Engine low body micro-thump (125 Hz -> 62 Hz in 14ms)
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(125, t);
      osc.frequency.exponentialRampToValueAtTime(62, t + 0.014);

      const thumpGain = ctx.createGain();
      thumpGain.gain.setValueAtTime(0.075, t);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.015);

      osc.connect(thumpGain);
      thumpGain.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.016);
    } catch {
      // Fail silently if audio context is blocked prior to user activation
    }
  }
}

export const tapticSoundEngine = new TapticSoundEngine();
