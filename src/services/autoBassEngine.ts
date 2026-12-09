import { midiEngine } from './midiEngine';
import { midiNoteToName } from './midiFileParser';

export const DEFAULT_BASS_CHANNEL = 5;
export const SAFE_BASS_CHANNELS = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15] as const;

export function clampSafeBassChannel(ch: unknown): number {
  const n = Number(ch);
  if (!Number.isFinite(n)) return DEFAULT_BASS_CHANNEL;
  return Math.max(5, Math.min(15, Math.round(n)));
}

export type BassLoopPhase = 'idle' | 'recording' | 'playing';
export type FollowKeyRange = 'left_hand' | 'all_keys';
export type RecordingLengthMode = 'free' | 1 | 2 | 4;

export interface RecordedBassEvent {
  timeMs: number;
  type: 'note_on' | 'note_off';
  midi: number;
  velocity?: number;
}

export interface RecordedBassLoop {
  id: string;
  channel: number;
  referenceRootMidi: number;
  referenceRootName: string;
  durationMs: number;
  baseBpm: number;
  noteCount: number;
  events: RecordedBassEvent[];
  recordedAt: number;
}

export interface AutoBassState {
  phase: BassLoopPhase;
  isPlaying: boolean;
  isRecording: boolean;
  hasLoop: boolean;
  channel: number;
  bpm: number;
  baseBpm: number;
  beatNumber: 1 | 2 | 3 | 4;
  progressPct: number;
  recordedNoteCount: number;
  loopDurationMs: number;
  loopNoteCount: number;
  referenceRootMidi: number | null;
  referenceRootName: string;
  activeRootName: string;
  transposeSemitones: number;
  followMeEnabled: boolean;
  followRange: FollowKeyRange;
  recordingLengthMode: RecordingLengthMode;
  isCapturingNew: boolean;
  liveOverrideActive: boolean;
}

type BassListener = (state: AutoBassState) => void;

const LOOP_STORAGE_KEY = 'korg_auto_bass_live_loop_v4';
const CHANNEL_STORAGE_KEY = 'korg_auto_bass_channel_v2';
const FOLLOW_STORAGE_KEY = 'korg_auto_bass_follow_me_v3';
const FOLLOW_RANGE_STORAGE_KEY = 'korg_auto_bass_follow_range_v3';
const LENGTH_MODE_STORAGE_KEY = 'korg_auto_bass_length_mode_v1';

class AutoBassEngine {
  private phase: BassLoopPhase = 'idle';
  private channel: number = DEFAULT_BASS_CHANNEL;
  private bpm: number = 115;
  private savedLoop: RecordedBassLoop | null = null;
  private transposeSemitones: number = 0;
  private followMeEnabled: boolean = true;
  private followRange: FollowKeyRange = 'left_hand';
  private recordingLengthMode: RecordingLengthMode = 'free';

  // Playback cursor & drift-free scheduler
  private loopCursorMs: number = 0;
  private nextEventIndex: number = 0;
  private loopCycleStartPerfMs: number = 0;
  private loopTimerId: number | null = null;
  private loopVersion: number = 0;
  private activeHeldNotes: Map<string, { channel: number; note: number }> = new Map();

  // Live MIDI Recording
  private recordFirstNotePerfMs: number | null = null;
  private recordRefRootMidi: number | null = null;
  private recordedRawEvents: RecordedBassEvent[] = [];
  private recordedHeldNotes: Set<number> = new Set();
  private recordedNoteCount: number = 0;

  // Follow-Me Auto-Capture (Zero Overlap Guarantee)
  private isCapturingNew: boolean = false;
  private captureStartPerfMs: number = 0;
  private tempCapturedEvents: RecordedBassEvent[] = [];
  private captureHeldNotes: Set<number> = new Set();
  private captureDebounceTimer: number | null = null;

  // Live Band Controls
  private liveOverrideActive: boolean = false;

  // Unified MIDI Input subscription
  private unsubMidiNotes: (() => void) | null = null;
  private listeners: Set<BassListener> = new Set();

  constructor() {
    try {
      const savedCh = Number(localStorage.getItem(CHANNEL_STORAGE_KEY));
      this.channel = clampSafeBassChannel(savedCh || DEFAULT_BASS_CHANNEL);
    } catch {
      this.channel = DEFAULT_BASS_CHANNEL;
    }

    try {
      const savedFollow = localStorage.getItem(FOLLOW_STORAGE_KEY);
      if (savedFollow !== null) this.followMeEnabled = savedFollow === 'true';
    } catch {}

    try {
      const savedRange = localStorage.getItem(FOLLOW_RANGE_STORAGE_KEY);
      if (savedRange === 'all_keys' || savedRange === 'left_hand') {
        this.followRange = savedRange;
      }
    } catch {}

    try {
      const savedMode = localStorage.getItem(LENGTH_MODE_STORAGE_KEY);
      if (savedMode === 'free' || savedMode === '1' || savedMode === '2' || savedMode === '4') {
        this.recordingLengthMode = savedMode === 'free' ? 'free' : (Number(savedMode) as 1 | 2 | 4);
      }
    } catch {}

    try {
      const rawLoop = localStorage.getItem(LOOP_STORAGE_KEY);
      if (rawLoop) {
        const parsed = JSON.parse(rawLoop) as RecordedBassLoop;
        if (parsed && Array.isArray(parsed.events) && parsed.events.length > 0) {
          this.savedLoop = {
            ...parsed,
            channel: clampSafeBassChannel(this.channel),
            baseBpm: Math.max(40, Math.min(240, Number(parsed.baseBpm) || 115)),
            durationMs: Math.max(250, Number(parsed.durationMs) || 1000),
          };
          this.bpm = this.savedLoop.baseBpm;
        }
      }
    } catch {}

    void this.ensureMidiInputListeners();
  }

  public reloadFromStorage() {
    if (this.phase !== 'idle') {
      this.stopBass(this.channel);
    }
    this.savedLoop = null;
    this.bpm = 115;
    this.transposeSemitones = 0;
    this.followMeEnabled = true;
    this.followRange = 'left_hand';
    this.recordingLengthMode = 'free';
    this.channel = DEFAULT_BASS_CHANNEL;
    this.isCapturingNew = false;
    this.liveOverrideActive = false;
    this.notify();
  }

  private clampNote(n: number): number {
    return Math.max(0, Math.min(127, Math.round(n)));
  }

  private persistLoop(loop: RecordedBassLoop | null) {
    try {
      if (loop) {
        localStorage.setItem(LOOP_STORAGE_KEY, JSON.stringify(loop));
      } else {
        localStorage.removeItem(LOOP_STORAGE_KEY);
      }
    } catch {}
  }

  public getState(): AutoBassState {
    const loop = this.savedLoop;
    const duration = loop ? loop.durationMs : 0;
    const pct =
      this.phase === 'playing' && duration > 0
        ? Math.min(100, Math.round((this.loopCursorMs / duration) * 100))
        : 0;
    const beatNumber: 1 | 2 | 3 | 4 =
      this.phase === 'playing' && duration > 0
        ? ((Math.floor((this.loopCursorMs / duration) * 4) % 4) + 1 as 1 | 2 | 3 | 4)
        : 1;

    const refMidi = loop ? loop.referenceRootMidi : this.recordRefRootMidi;
    const refName = refMidi !== null ? midiNoteToName(refMidi) : '—';
    const activeName =
      refMidi !== null ? midiNoteToName(this.clampNote(refMidi + this.transposeSemitones)) : '—';

    return {
      phase: this.phase,
      isPlaying: this.phase === 'playing',
      isRecording: this.phase === 'recording',
      hasLoop: Boolean(loop && loop.events.length > 0),
      channel: this.channel,
      bpm: this.bpm,
      baseBpm: loop?.baseBpm ?? this.bpm,
      beatNumber,
      progressPct: pct,
      recordedNoteCount: this.recordedNoteCount,
      loopDurationMs: duration,
      loopNoteCount: loop?.noteCount ?? 0,
      referenceRootMidi: refMidi,
      referenceRootName: refName,
      activeRootName: activeName,
      transposeSemitones: this.transposeSemitones,
      followMeEnabled: this.followMeEnabled,
      followRange: this.followRange,
      recordingLengthMode: this.recordingLengthMode,
      isCapturingNew: this.isCapturingNew,
      liveOverrideActive: this.liveOverrideActive,
    };
  }

  public subscribe(cb: BassListener): () => void {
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

  public setChannel(nextCh: number) {
    const safeCh = clampSafeBassChannel(nextCh);
    if (safeCh === this.channel) return;
    if (this.phase === 'playing') {
      this.flushActiveNotes(true, this.channel);
    }
    this.channel = safeCh;
    try {
      localStorage.setItem(CHANNEL_STORAGE_KEY, String(safeCh));
    } catch {}
    if (this.savedLoop) {
      this.savedLoop = { ...this.savedLoop, channel: safeCh };
      this.persistLoop(this.savedLoop);
    }
    this.notify();
  }

  public setBpm(nextBpm: number) {
    this.bpm = Math.max(40, Math.min(240, Math.round(Number(nextBpm) || 115)));
    this.notify();
  }

  public setRecordingLengthMode(mode: RecordingLengthMode) {
    this.recordingLengthMode = mode;
    try {
      localStorage.setItem(LENGTH_MODE_STORAGE_KEY, String(mode));
    } catch {}
    this.notify();
  }

  public setLiveOverride(active: boolean) {
    this.liveOverrideActive = active;
    if (active) {
      this.flushActiveNotes(true, this.channel);
    }
    this.notify();
  }

  public setFollowMeEnabled(enabled: boolean) {
    this.followMeEnabled = enabled;
    try {
      localStorage.setItem(FOLLOW_STORAGE_KEY, String(enabled));
    } catch {}
    this.notify();
  }

  public setFollowRange(range: FollowKeyRange) {
    this.followRange = range;
    try {
      localStorage.setItem(FOLLOW_RANGE_STORAGE_KEY, range);
    } catch {}
    this.notify();
  }

  public resetTranspose() {
    if (this.transposeSemitones === 0) return;
    if (this.phase === 'playing' && this.activeHeldNotes.size > 0) {
      this.flushActiveNotes(false, this.channel);
    }
    this.transposeSemitones = 0;
    this.notify();
  }

  private flushActiveNotes(sendAllNotesOff: boolean, explicitChannel?: number) {
    const channelsToClean = new Set<number>([clampSafeBassChannel(explicitChannel ?? this.channel)]);
    this.activeHeldNotes.forEach(({ channel, note }) => {
      const safeCh = clampSafeBassChannel(channel);
      const chIdx = safeCh - 1;
      channelsToClean.add(safeCh);
      midiEngine.sendRaw(
        [0x80 | chIdx, this.clampNote(note), 0],
        `Auto-Bass Note Off: ${note} [Ch ${safeCh}]`,
        'note_off',
        safeCh
      );
    });
    this.activeHeldNotes.clear();

    if (sendAllNotesOff) {
      channelsToClean.forEach((ch) => {
        const safeCh = clampSafeBassChannel(ch);
        const chIdx = safeCh - 1;
        midiEngine.sendRaw(
          [0xB0 | chIdx, 123, 0],
          `Auto-Bass All Notes Off (CC#123) [Ch ${safeCh}]`,
          'cc',
          safeCh
        );
      });
    }
  }

  public async handleOneTapCycle(): Promise<'recording_started' | 'loop_started' | 'empty_recording'> {
    if (this.phase === 'recording') {
      const captured = this.finishRecordingToLoop();
      if (!captured) {
        return 'empty_recording';
      }
      this.startLoopPlayback();
      return 'loop_started';
    }

    await this.startRecordingFresh();
    return 'recording_started';
  }

  public async startRecordingFresh(): Promise<void> {
    if (this.loopTimerId !== null) {
      window.clearTimeout(this.loopTimerId);
      this.loopTimerId = null;
    }
    if (this.phase === 'playing') {
      this.flushActiveNotes(true, this.channel);
    }

    this.savedLoop = null;
    this.persistLoop(null);
    this.transposeSemitones = 0;
    this.isCapturingNew = false;

    this.phase = 'recording';
    this.recordFirstNotePerfMs = null;
    this.recordRefRootMidi = null;
    this.recordedRawEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedNoteCount = 0;

    await this.ensureMidiInputListeners();
    this.notify();
  }

  private finishRecordingToLoop(): RecordedBassLoop | null {
    if (this.recordedRawEvents.length === 0 || this.recordRefRootMidi === null || this.recordFirstNotePerfMs === null) {
      this.phase = 'idle';
      this.recordedRawEvents = [];
      this.recordedHeldNotes.clear();
      this.recordedNoteCount = 0;
      this.recordFirstNotePerfMs = null;
      this.recordRefRootMidi = null;
      this.notify();
      return null;
    }

    const now = performance.now();
    const elapsedSinceFirstMs = Math.max(120, now - this.recordFirstNotePerfMs);
    const lastEventMs = this.recordedRawEvents[this.recordedRawEvents.length - 1].timeMs;

    this.recordedHeldNotes.forEach((midi) => {
      this.recordedRawEvents.push({
        timeMs: elapsedSinceFirstMs,
        type: 'note_off',
        midi,
      });
    });
    this.recordedHeldNotes.clear();

    const sorted = [...this.recordedRawEvents].sort((a, b) => a.timeMs - b.timeMs);
    const beatMs = 60000 / this.bpm;
    const barMs = beatMs * 4;

    let targetDurationMs = Math.max(250, lastEventMs + 60);
    if (this.recordingLengthMode !== 'free') {
      const bars = Number(this.recordingLengthMode);
      targetDurationMs = bars * barMs;
    } else {
      const rawBars = Math.max(1, Math.round(targetDurationMs / barMs));
      targetDurationMs = rawBars * barMs;
    }

    const loop: RecordedBassLoop = {
      id: `bass_live_${Date.now()}`,
      channel: clampSafeBassChannel(this.channel),
      referenceRootMidi: this.recordRefRootMidi,
      referenceRootName: midiNoteToName(this.recordRefRootMidi),
      durationMs: Math.round(targetDurationMs),
      baseBpm: this.bpm,
      noteCount: this.recordedNoteCount,
      events: sorted,
      recordedAt: Date.now(),
    };

    this.savedLoop = loop;
    this.persistLoop(loop);
    this.transposeSemitones = 0;
    this.recordedRawEvents = [];
    this.recordedNoteCount = 0;
    this.recordFirstNotePerfMs = null;
    this.recordRefRootMidi = null;

    return loop;
  }

  public startLoopPlayback() {
    if (!this.savedLoop || this.savedLoop.events.length === 0) return;

    if (this.loopTimerId !== null) {
      window.clearTimeout(this.loopTimerId);
      this.loopTimerId = null;
    }
    this.flushActiveNotes(false, this.channel);

    this.phase = 'playing';
    this.loopCursorMs = 0;
    this.nextEventIndex = 0;
    this.loopCycleStartPerfMs = performance.now();
    this.loopVersion++;

    void this.ensureMidiInputListeners();

    this.processLoopWindow(0);
    this.scheduleNextTick();

    this.notify();
  }

  public syncToBeatOne() {
    if (!this.savedLoop || this.savedLoop.events.length === 0) return;
    if (this.phase !== 'playing') {
      this.startLoopPlayback();
      return;
    }
    this.flushActiveNotes(false, this.channel);
    this.loopCursorMs = 0;
    this.nextEventIndex = 0;
    this.loopCycleStartPerfMs = performance.now();
    this.processLoopWindow(0);
    this.notify();
  }

  public stopBass(explicitChannel?: number) {
    if (this.loopTimerId !== null) {
      window.clearTimeout(this.loopTimerId);
      this.loopTimerId = null;
    }
    if (this.captureDebounceTimer !== null) {
      window.clearTimeout(this.captureDebounceTimer);
      this.captureDebounceTimer = null;
    }

    this.recordedRawEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedNoteCount = 0;
    this.recordFirstNotePerfMs = null;
    this.recordRefRootMidi = null;
    this.isCapturingNew = false;
    this.liveOverrideActive = false;

    this.phase = 'idle';
    this.loopCursorMs = 0;
    this.nextEventIndex = 0;

    this.flushActiveNotes(true, clampSafeBassChannel(explicitChannel ?? this.channel));
    this.notify();
  }

  public clearSavedLoop() {
    this.stopBass(this.channel);
    this.savedLoop = null;
    this.transposeSemitones = 0;
    this.persistLoop(null);
    this.notify();
  }

  private dispatchBassEvent(ev: RecordedBassEvent) {
    if (this.liveOverrideActive) return;
    const safeCh = clampSafeBassChannel(this.channel);
    const chIdx = safeCh - 1;
    const note = this.clampNote(ev.midi + this.transposeSemitones);
    const key = `${safeCh}:${note}`;

    if (ev.type === 'note_on') {
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity ?? 108)));
      if (this.activeHeldNotes.has(key)) {
        midiEngine.sendRaw(
          [0x80 | chIdx, note, 0],
          `Auto-Bass Retrigger Off: ${midiNoteToName(note)} [Ch ${safeCh}]`,
          'note_off',
          safeCh
        );
      }
      this.activeHeldNotes.set(key, { channel: safeCh, note });
      midiEngine.sendRaw(
        [0x90 | chIdx, note, vel],
        `Auto-Bass Note On: ${midiNoteToName(note)} Vel ${vel} [Ch ${safeCh}]`,
        'note_on',
        safeCh
      );
    } else {
      this.activeHeldNotes.delete(key);
      midiEngine.sendRaw(
        [0x80 | chIdx, note, 0],
        `Auto-Bass Note Off: ${midiNoteToName(note)} [Ch ${safeCh}]`,
        'note_off',
        safeCh
      );
    }
  }

  private processLoopWindow(targetMs: number) {
    if (!this.savedLoop) return;
    const events = this.savedLoop.events;
    while (this.nextEventIndex < events.length && events[this.nextEventIndex].timeMs <= targetMs) {
      this.dispatchBassEvent(events[this.nextEventIndex]);
      this.nextEventIndex++;
    }
  }

  private scheduleNextTick() {
    if (this.phase !== 'playing' || !this.savedLoop) return;
    const now = performance.now();
    const durationMs = this.savedLoop.durationMs;
    const elapsed = now - this.loopCycleStartPerfMs;

    if (elapsed >= durationMs - 3 && elapsed < durationMs) {
      this.flushActiveNotes(false, this.channel);
    }

    if (elapsed >= durationMs) {
      this.loopCycleStartPerfMs += durationMs;
      this.loopCursorMs = 0;
      this.nextEventIndex = 0;
      this.processLoopWindow(0);
    } else {
      this.loopCursorMs = elapsed;
      this.processLoopWindow(this.loopCursorMs);
    }

    this.notify();
    this.loopTimerId = window.setTimeout(() => this.scheduleNextTick(), 10);
  }

  private processIncomingNote(midi: number, velocity: number, isNoteOn: boolean, sourceChannel?: number) {
    if (this.phase === 'playing' && sourceChannel !== undefined && sourceChannel === this.channel && !this.isCapturingNew) {
      return;
    }

    const now = performance.now();

    if (this.phase === 'recording') {
      if (this.recordFirstNotePerfMs === null) {
        if (!isNoteOn) return;
        this.recordFirstNotePerfMs = now;
        this.recordRefRootMidi = midi;
      }

      const timeMs = Math.max(0, Math.round(now - this.recordFirstNotePerfMs));
      if (isNoteOn) {
        this.recordedHeldNotes.add(midi);
        this.recordedNoteCount++;
        this.recordedRawEvents.push({
          timeMs,
          type: 'note_on',
          midi,
          velocity: Math.max(1, Math.min(127, velocity)),
        });
      } else {
        this.recordedHeldNotes.delete(midi);
        this.recordedRawEvents.push({
          timeMs,
          type: 'note_off',
          midi,
        });
      }
      this.notify();
      return;
    }

    if (this.phase === 'playing' && this.followMeEnabled && !this.liveOverrideActive) {
      const isLeftHand = this.followRange === 'all_keys' || midi <= 60;
      if (!isLeftHand) return;

      if (isNoteOn) {
        if (!this.isCapturingNew) {
          this.isCapturingNew = true;
          this.flushActiveNotes(true, this.channel);
          this.captureStartPerfMs = now;
          this.tempCapturedEvents = [];
          this.captureHeldNotes.clear();
          if (this.captureDebounceTimer !== null) {
            window.clearTimeout(this.captureDebounceTimer);
            this.captureDebounceTimer = null;
          }
          this.recordRefRootMidi = midi;
          this.notify();
        }

        this.captureHeldNotes.add(midi);
        this.tempCapturedEvents.push({
          timeMs: Math.max(0, Math.round(now - this.captureStartPerfMs)),
          type: 'note_on',
          midi,
          velocity: Math.max(1, Math.min(127, velocity)),
        });
      } else if (this.isCapturingNew) {
        this.captureHeldNotes.delete(midi);
        this.tempCapturedEvents.push({
          timeMs: Math.max(0, Math.round(now - this.captureStartPerfMs)),
          type: 'note_off',
          midi,
        });

        if (this.captureHeldNotes.size === 0) {
          if (this.captureDebounceTimer !== null) {
            window.clearTimeout(this.captureDebounceTimer);
          }
          this.captureDebounceTimer = window.setTimeout(() => {
            this.finalizeNewCapture();
          }, 200);
        }
      } else {
        if (this.savedLoop) {
          let delta = midi - this.savedLoop.referenceRootMidi;
          while (delta > 12) delta -= 12;
          while (delta < -12) delta += 12;
          if (delta !== this.transposeSemitones) {
            this.flushActiveNotes(false, this.channel);
            this.transposeSemitones = delta;
            this.notify();
          }
        }
      }
    }
  }

  private finalizeNewCapture() {
    if (!this.isCapturingNew) return;
    this.isCapturingNew = false;
    if (this.captureDebounceTimer !== null) {
      window.clearTimeout(this.captureDebounceTimer);
      this.captureDebounceTimer = null;
    }

    if (this.tempCapturedEvents.length === 0 || this.recordRefRootMidi === null) {
      this.notify();
      return;
    }

    const sorted = [...this.tempCapturedEvents].sort((a, b) => a.timeMs - b.timeMs);
    const lastMs = sorted[sorted.length - 1].timeMs;
    const beatMs = 60000 / this.bpm;
    const barMs = beatMs * 4;

    const rawDurationMs = Math.max(250, lastMs + 60);
    const exactBars = Math.max(1, Math.round(rawDurationMs / barMs));
    const exactDurationMs = exactBars * barMs;

    const newLoop: RecordedBassLoop = {
      id: `bass_live_${Date.now()}`,
      channel: clampSafeBassChannel(this.channel),
      referenceRootMidi: this.recordRefRootMidi,
      referenceRootName: midiNoteToName(this.recordRefRootMidi),
      durationMs: Math.round(exactDurationMs),
      baseBpm: this.bpm,
      noteCount: sorted.filter(e => e.type === 'note_on').length,
      events: sorted,
      recordedAt: Date.now(),
    };

    this.savedLoop = newLoop;
    this.persistLoop(newLoop);
    this.transposeSemitones = 0;
    this.tempCapturedEvents = [];
    this.captureHeldNotes.clear();

    this.startLoopPlayback();
  }

  private detachMidiInputListeners() {
    if (this.unsubMidiNotes) {
      this.unsubMidiNotes();
      this.unsubMidiNotes = null;
    }
  }

  private async ensureMidiInputListeners() {
    midiEngine.refreshNativeMidiIn();
    if (this.unsubMidiNotes) return;
    if (!midiEngine.getInputs().length && midiEngine.checkMidiSupport()) {
      try {
        await midiEngine.initialize();
      } catch (_) {}
    }

    this.unsubMidiNotes = midiEngine.subscribeNotes((note, velocity, isNoteOn, channel) => {
      this.processIncomingNote(note, velocity, isNoteOn, channel);
    });
  }
}

export const autoBassEngine = new AutoBassEngine();
