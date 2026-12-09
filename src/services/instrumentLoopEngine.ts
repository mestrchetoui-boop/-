/**
 * Web Audio API Instrument Loop Engine (WAV / MP3 / M4A / OGG)
 * - Uses AudioBufferSourceNode with seamless Zero-Crossing + 15ms Equal-Power Crossfade looping
 * - Includes automatic Solo Instrument High-Pass Filter (~110Hz) to isolate lead instruments from low drums/bass
 * - Live Gain (Volume) and PlaybackRate (Speed / Pitch) control without affecting MIDI Ch 1..16
 */

export interface InstrumentLoopPlaybackState {
  isPlaying: boolean;
  activeClipId: string | null;
  activeClipName: string;
  loopEnabled: boolean;
  filterEnabled: boolean;
  volume: number; // 0.0 .. 1.0
  speed: number;  // 0.75 .. 1.25
  progressSec: number;
  durationSec: number;
}

type LoopStateListener = (state: InstrumentLoopPlaybackState) => void;

const CROSSFADE_SEC = 0.015; // 15ms seamless loop crossfade
const ZERO_CROSSING_SEARCH_SEC = 0.025; // Search up to 25ms at edges for zero-crossing alignment
const SOLO_HPF_HZ = 110; // High-Pass Filter ~110Hz for clean solo instrument isolation

/**
 * Pure helper exported for testing & audio processing:
 * Finds nearest zero-crossing index to `targetIdx` within `[minIdx, maxIdx]`.
 */
export function findNearestZeroCrossing(
  channelData: Float32Array,
  targetIdx: number,
  minIdx: number,
  maxIdx: number
): number {
  const len = channelData.length;
  if (len < 2) return Math.max(0, Math.min(len - 1, targetIdx));
  const lo = Math.max(1, Math.min(len - 1, minIdx));
  const hi = Math.max(lo, Math.min(len - 1, maxIdx));
  const clampedTarget = Math.max(lo, Math.min(hi, targetIdx));

  let bestIdx = clampedTarget;
  let bestDist = Infinity;

  for (let i = lo; i <= hi; i++) {
    const prev = channelData[i - 1];
    const curr = channelData[i];
    if ((prev <= 0 && curr >= 0) || (prev >= 0 && curr <= 0)) {
      const dist = Math.abs(i - clampedTarget);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
        if (dist === 0) break;
      }
    }
  }
  return bestIdx;
}

/**
 * Produces seamless loop channel sample arrays using Zero-Crossing alignment
 * and a 15ms Equal-Power Crossfade overlap between the loop tail and head.
 */
export function buildSeamlessCrossfadeChannels(
  rawChannels: Float32Array[],
  sampleRate: number
): Float32Array[] {
  if (!rawChannels || rawChannels.length === 0) return [];
  const rawLength = rawChannels[0].length;
  if (rawLength < 64) {
    return rawChannels.map((ch) => new Float32Array(ch));
  }

  // 1. Align loop boundaries to zero-crossings on primary channel to prevent edge DC clicks
  const primary = rawChannels[0];
  const searchSamples = Math.min(
    Math.floor(rawLength * 0.1),
    Math.max(8, Math.round(sampleRate * ZERO_CROSSING_SEARCH_SEC))
  );
  const startIdx = findNearestZeroCrossing(primary, 0, 1, Math.min(rawLength - 32, searchSamples));
  const endIdx = findNearestZeroCrossing(
    primary,
    rawLength - 1,
    Math.max(startIdx + 32, rawLength - 1 - searchSamples),
    rawLength - 1
  );

  const spanLen = Math.max(32, endIdx - startIdx);
  const fadeSamples = Math.min(
    Math.floor(spanLen / 4),
    Math.max(8, Math.round(sampleRate * CROSSFADE_SEC))
  );
  const outLength = Math.max(16, spanLen - fadeSamples);

  // 2. Apply 15ms Equal-Power Crossfade (tail blended into head):
  // out[0..fade-1] = head * sin(theta) + tail * cos(theta)
  // At wrap (out[outLength - 1] -> out[0]): raw[startIdx + spanLen - fadeSamples - 1] -> raw[startIdx + spanLen - fadeSamples]
  return rawChannels.map((raw) => {
    const out = new Float32Array(outLength);
    for (let i = 0; i < fadeSamples; i++) {
      const t = i / fadeSamples;
      const theta = t * (Math.PI / 2);
      const headSample = raw[startIdx + i] ?? 0;
      const tailSample = raw[startIdx + spanLen - fadeSamples + i] ?? 0;
      out[i] = headSample * Math.sin(theta) + tailSample * Math.cos(theta);
    }
    for (let i = fadeSamples; i < outLength; i++) {
      out[i] = raw[startIdx + i] ?? 0;
    }
    return out;
  });
}

class InstrumentLoopEngine {
  private audioCtx: AudioContext | null = null;
  private sourceNode: AudioBufferSourceNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private gainNode: GainNode | null = null;
  private decodedCache = new Map<string, AudioBuffer>();

  private isPlaying = false;
  private activeClipId: string | null = null;
  private activeClipName = '';
  private loopEnabled = true;
  private filterEnabled = true; // Auto-enabled High-Pass ~110Hz for clean solo instruments
  private volume = 0.9;
  private speed = 1.0;
  private progressSec = 0;
  private durationSec = 0;

  private playStartedAtCtxTime = 0;
  private progressTimer: number | null = null;
  private listeners = new Set<LoopStateListener>();

  public getState(): InstrumentLoopPlaybackState {
    return {
      isPlaying: this.isPlaying,
      activeClipId: this.activeClipId,
      activeClipName: this.activeClipName,
      loopEnabled: this.loopEnabled,
      filterEnabled: this.filterEnabled,
      volume: this.volume,
      speed: this.speed,
      progressSec: Number(this.progressSec.toFixed(2)),
      durationSec: Number(this.durationSec.toFixed(2)),
    };
  }

  public subscribe(cb: LoopStateListener): () => void {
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

  private ensureContext(): AudioContext {
    if (!this.audioCtx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new Ctx();
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  private prepareSeamlessAudioBuffer(ctx: AudioContext, rawBuffer: AudioBuffer): AudioBuffer {
    const channels: Float32Array[] = [];
    for (let c = 0; c < rawBuffer.numberOfChannels; c++) {
      channels.push(rawBuffer.getChannelData(c));
    }
    const smoothed = buildSeamlessCrossfadeChannels(channels, rawBuffer.sampleRate);
    if (smoothed.length === 0 || smoothed[0].length === 0) {
      return rawBuffer;
    }

    const outBuf = ctx.createBuffer(
      smoothed.length,
      smoothed[0].length,
      rawBuffer.sampleRate
    );
    for (let c = 0; c < smoothed.length; c++) {
      outBuf.copyToChannel(new Float32Array(smoothed[c]), c);
    }
    return outBuf;
  }

  private stopProgressTimer() {
    if (this.progressTimer !== null) {
      window.clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private tearDownNodes() {
    if (this.sourceNode) {
      try {
        this.sourceNode.onended = null;
        this.sourceNode.stop();
      } catch {}
      try {
        this.sourceNode.disconnect();
      } catch {}
      this.sourceNode = null;
    }
    if (this.filterNode) {
      try {
        this.filterNode.disconnect();
      } catch {}
      this.filterNode = null;
    }
    if (this.gainNode) {
      try {
        this.gainNode.disconnect();
      } catch {}
      this.gainNode = null;
    }
  }

  private applyFilterRouting() {
    if (!this.audioCtx || !this.filterNode) return;
    const now = this.audioCtx.currentTime;
    if (this.filterEnabled) {
      this.filterNode.type = 'highpass';
      this.filterNode.frequency.setTargetAtTime(SOLO_HPF_HZ, now, 0.015);
      this.filterNode.Q.setTargetAtTime(0.707, now, 0.015);
    } else {
      // Transparent pass-through when filter is toggled off
      this.filterNode.type = 'allpass';
      this.filterNode.frequency.setTargetAtTime(1000, now, 0.015);
      this.filterNode.Q.setTargetAtTime(0.707, now, 0.015);
    }
  }

  public async playClip(
    clipId: string,
    clipName: string,
    blob: Blob,
    options?: { speed?: number; volume?: number; loop?: boolean; filterEnabled?: boolean }
  ): Promise<void> {
    if (options?.speed !== undefined) {
      this.speed = Math.max(0.75, Math.min(1.25, Number(options.speed) || 1.0));
    }
    if (options?.volume !== undefined) {
      this.volume = Math.max(0, Math.min(1, Number(options.volume)));
    }
    if (options?.loop !== undefined) {
      this.loopEnabled = Boolean(options.loop);
    }
    if (options?.filterEnabled !== undefined) {
      this.filterEnabled = Boolean(options.filterEnabled);
    }

    const ctx = this.ensureContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    this.stopProgressTimer();
    this.tearDownNodes();

    let loopBuffer = this.decodedCache.get(clipId);
    if (!loopBuffer) {
      const arrayBuf = await blob.arrayBuffer();
      const rawBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
      loopBuffer = this.prepareSeamlessAudioBuffer(ctx, rawBuffer);
      this.decodedCache.set(clipId, loopBuffer);
    }

    const source = ctx.createBufferSource();
    source.buffer = loopBuffer;
    source.loop = this.loopEnabled;
    source.loopStart = 0;
    source.loopEnd = loopBuffer.duration;
    source.playbackRate.value = this.speed;

    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();
    gain.gain.value = this.volume;

    source.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);

    this.sourceNode = source;
    this.filterNode = filter;
    this.gainNode = gain;
    this.applyFilterRouting();

    this.activeClipId = clipId;
    this.activeClipName = clipName;
    this.durationSec = loopBuffer.duration;
    this.progressSec = 0;
    this.playStartedAtCtxTime = ctx.currentTime;
    this.isPlaying = true;

    source.onended = () => {
      if (this.sourceNode === source) {
        this.stop();
      }
    };

    source.start(0);

    this.progressTimer = window.setInterval(() => {
      if (!this.isPlaying || !this.audioCtx || this.durationSec <= 0) return;
      const elapsed = Math.max(0, (this.audioCtx.currentTime - this.playStartedAtCtxTime) * this.speed);
      this.progressSec = this.loopEnabled
        ? elapsed % this.durationSec
        : Math.min(this.durationSec, elapsed);
      this.notify();
    }, 60);

    this.notify();
  }

  public stop() {
    this.stopProgressTimer();
    this.tearDownNodes();
    this.isPlaying = false;
    this.progressSec = 0;
    this.activeClipId = null;
    this.activeClipName = '';
    this.notify();
  }

  public evictCache(clipId: string) {
    this.decodedCache.delete(clipId);
  }

  public setLoopEnabled(loop: boolean) {
    this.loopEnabled = Boolean(loop);
    if (this.sourceNode) {
      this.sourceNode.loop = this.loopEnabled;
    }
    this.notify();
  }

  public setFilterEnabled(enabled: boolean) {
    this.filterEnabled = Boolean(enabled);
    this.applyFilterRouting();
    this.notify();
  }

  public setVolume(vol: number) {
    const clamped = Math.max(0, Math.min(1, Number(vol)));
    this.volume = Number.isFinite(clamped) ? clamped : 0.9;
    if (this.gainNode && this.audioCtx) {
      this.gainNode.gain.setTargetAtTime(this.volume, this.audioCtx.currentTime, 0.015);
    }
    this.notify();
  }

  public setSpeed(nextSpeed: number) {
    const clamped = Math.max(0.75, Math.min(1.25, Number(nextSpeed) || 1.0));
    this.speed = Number(clamped.toFixed(2));
    if (this.sourceNode && this.audioCtx) {
      this.sourceNode.playbackRate.setTargetAtTime(this.speed, this.audioCtx.currentTime, 0.015);
    }
    this.notify();
  }
}

export const instrumentLoopEngine = new InstrumentLoopEngine();
