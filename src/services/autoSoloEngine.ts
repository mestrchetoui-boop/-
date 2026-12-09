import {
  AutoSoloPreset,
  LockedSoloSound,
  SoloMidiEvent,
} from '../types';
import { midiEngine } from './midiEngine';

const SOLO_LOCK_SOUND_STORAGE_KEY = 'korg_auto_solo_lock_sound_v1';

export interface AutoSoloPlaybackState {
  isPlaying: boolean;
  activePresetId: string | null;
  activePresetName: string;
  activeChannel: number;
  bpm: number;
  octaveShift: number; // -2 | -1 | 0 | +1 | +2 (-24..+24 semitones)
  isLooping: boolean;
  lockRecordedSound: boolean;
  activeLockedSoundName: string;
  progressBeat: number;
  lengthBeats: number;
  isRecording: boolean;
  recordChannel: number;
  recordedNoteCount: number;
  recordedBendCount: number;
  recordedFxCount: number;
  recordedEventCount: number;
}

type StateListener = (state: AutoSoloPlaybackState) => void;

export const DEFAULT_PURE_SOLO_CHANNEL = 1; // Ch 1 (Upper 1)

/**
 * Pure Solo Sound & FX CCs ONLY:
 * - CC 0:  Bank Select MSB
 * - CC 1:  Modulation
 * - CC 7:  Channel Volume
 * - CC 11: Expression
 * - CC 32: Bank Select LSB
 * - CC 64: Sustain Pedal
 * - CC 91: Reverb Send
 * - CC 93: Chorus Send
 * Strictly NEVER includes CC 121 (Reset All Controllers) or RPN/NRPN/SysEx so Tashreeq stays intact.
 */
export const ALLOWED_SOLO_CCS = new Set<number>([0, 1, 7, 11, 32, 64, 91, 93]);

const SUPPORTED_SOLO_PLAYBACK_TYPES = new Set<SoloMidiEvent['type']>([
  'note_on',
  'note_off',
  'pitch_bend',
  'modulation',
  'cc',
  'program_change',
]);

class AutoSoloEngine {
  private isPlaying = false;
  private activePreset: AutoSoloPreset | null = null;
  private activePlayChannel = DEFAULT_PURE_SOLO_CHANNEL;
  private sortedEvents: SoloMidiEvent[] = [];
  private nextEventIndex = 0;

  private bpm = 112;
  private octaveShift = 0; // -2..+2
  private isLooping = true;
  private lockRecordedSound: boolean = (() => {
    try {
      return localStorage.getItem(SOLO_LOCK_SOUND_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  })();
  private currentBeat = 0;
  private lengthBeats = 4;
  private lastTickTimeMs = 0;
  private tickTimer: number | null = null;

  // Tracks active notes, sustained channels (CC#64), and pitch-bent channels (never sends CC#121)
  private activeNotes = new Map<string, { channel: number; note: number }>();
  private sustainedChannels = new Set<number>();
  private pitchBentChannels = new Set<number>();

  // Pure Solo MIDI Recording State (strictly single Solo Channel, ignores Bass/Drums/Other channels)
  private isRecording = false;
  private recordChannel = DEFAULT_PURE_SOLO_CHANNEL;
  private recordBpm = 112;
  private recordStartMs: number | null = null;
  private recordedEvents: SoloMidiEvent[] = [];
  private recordedHeldNotes = new Map<string, { channel: number; note: number }>();
  private recordedSustained = false;
  private recordedNoteCount = 0;
  private recordedBendCount = 0;
  private recordedFxCount = 0;
  private recordedSoundSnapshot: Omit<LockedSoloSound, 'enabled'> | null = null;
  private unsubRawMidiIn: (() => void) | null = null;

  private listeners = new Set<StateListener>();

  public getState(): AutoSoloPlaybackState {
    const activeLockedSoundName =
      this.activePreset?.lockedSound?.enabled
        ? this.activePreset.lockedSound.soundName ||
          this.activePreset.lockedSound.soundId ||
          `PC #${this.activePreset.lockedSound.pc}`
        : '';
    return {
      isPlaying: this.isPlaying,
      activePresetId: this.activePreset?.id ?? null,
      activePresetName: this.activePreset?.name ?? '',
      activeChannel: this.activePlayChannel,
      bpm: this.bpm,
      octaveShift: this.octaveShift,
      isLooping: this.isLooping,
      lockRecordedSound: this.lockRecordedSound,
      activeLockedSoundName,
      progressBeat: Number(this.currentBeat.toFixed(2)),
      lengthBeats: this.lengthBeats,
      isRecording: this.isRecording,
      recordChannel: this.recordChannel,
      recordedNoteCount: this.recordedNoteCount,
      recordedBendCount: this.recordedBendCount,
      recordedFxCount: this.recordedFxCount,
      recordedEventCount: this.recordedEvents.length,
    };
  }

  public subscribe(cb: StateListener): () => void {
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

  private clampChannel(ch: unknown, fallback: number = DEFAULT_PURE_SOLO_CHANNEL): number {
    const n = Number(ch);
    if (!Number.isFinite(n) || n < 1) return fallback;
    return Math.max(1, Math.min(16, Math.round(n)));
  }

  private clamp7(n: unknown): number {
    const num = Number(n);
    if (!Number.isFinite(num)) return 0;
    return Math.max(0, Math.min(127, Math.round(num)));
  }

  private clampNote(n: number): number {
    return Math.max(0, Math.min(127, Math.round(n)));
  }

  /**
   * Releases active sounding notes and optional Sustain/PitchBend.
   * Strictly NEVER sends CC#121 (Reset All Controllers) or any Scale/Tashreeq SysEx.
   */
  private flushActiveNotes(resetPitchBend: boolean, releaseSustain: boolean = true) {
    this.activeNotes.forEach(({ channel, note }) => {
      const chIdx = channel - 1;
      const clamped = this.clampNote(note);
      midiEngine.sendRaw(
        [0x80 | chIdx, clamped, 0],
        `Solo Note Off: Key ${clamped} [Ch ${channel}]`,
        'note_off',
        channel
      );
    });
    this.activeNotes.clear();

    if (releaseSustain) {
      this.sustainedChannels.forEach((ch) => {
        const chIdx = ch - 1;
        midiEngine.sendRaw(
          [0xB0 | chIdx, 64, 0],
          `Solo Sustain Release CC#64=0 [Ch ${ch}]`,
          'cc',
          ch
        );
      });
      this.sustainedChannels.clear();
    }

    if (resetPitchBend) {
      this.pitchBentChannels.forEach((ch) => {
        const chIdx = ch - 1;
        midiEngine.sendRaw(
          [0xE0 | chIdx, 0x00, 0x40],
          `Solo Pitch Bend Center [Ch ${ch}]`,
          'system',
          ch
        );
      });
      this.pitchBentChannels.clear();
    }
  }

  public setBpm(nextBpm: number) {
    const clamped = Math.max(40, Math.min(240, Math.round(Number(nextBpm) || 112)));
    this.bpm = clamped;
    this.notify();
  }

  public setLooping(loop: boolean) {
    this.isLooping = loop;
    this.notify();
  }

  public setLockRecordedSound(locked: boolean) {
    this.lockRecordedSound = Boolean(locked);
    try {
      localStorage.setItem(SOLO_LOCK_SOUND_STORAGE_KEY, String(this.lockRecordedSound));
    } catch {}
    this.notify();
  }

  /**
   * Instant Octave Shift (-2 / -1 / 0 / +1 / +2):
   * Shifts solo note pitches by ±12 or ±24 semitones without touching Pitch Bend or Tashreeq.
   */
  public setOctaveShift(nextOctave: number) {
    const clamped = Math.max(-2, Math.min(2, Math.round(Number(nextOctave) || 0)));
    if (clamped === this.octaveShift) return;
    if (this.isPlaying && this.activeNotes.size > 0) {
      // Flush active notes cleanly before shifting octave so zero notes hang
      this.flushActiveNotes(false, false);
    }
    this.octaveShift = clamped;
    this.notify();
  }

  public startSolo(
    preset: AutoSoloPreset,
    overrideBpm?: number,
    overrideChannel?: number
  ) {
    if (!preset || preset.events.length === 0) return;

    this.flushActiveNotes(true, true);
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }

    const ch = this.clampChannel(
      overrideChannel ?? preset.channel,
      DEFAULT_PURE_SOLO_CHANNEL
    );
    const shouldLockSound = Boolean(preset.lockedSound?.enabled);
    this.activePlayChannel = ch;
    this.activePreset = { ...preset, channel: ch };

    // Send locked sound selection BEFORE playing solo notes when Lock Recorded Sound is enabled
    if (shouldLockSound && preset.lockedSound) {
      midiEngine.recallLockedSoloSound(preset.lockedSound, ch);
    }

    const indexed = preset.events
      .filter((ev) => {
        if (!ev || !SUPPORTED_SOLO_PLAYBACK_TYPES.has(ev.type)) return false;
        // When Lock Recorded Sound is OFF, skip embedded Program/Bank overrides so keyboard sound remains active
        if (!shouldLockSound && ev.type === 'program_change') {
          return false;
        }
        if (ev.type === 'cc') {
          const ctrl = this.clamp7(ev.controller ?? 1);
          if (!shouldLockSound && (ctrl === 0 || ctrl === 32)) {
            return false;
          }
          return ALLOWED_SOLO_CCS.has(ctrl);
        }
        return true;
      })
      .map((ev, idx) => ({ ev, idx }));

    indexed.sort((a, b) => {
      if (a.ev.beatOffset !== b.ev.beatOffset) {
        return a.ev.beatOffset - b.ev.beatOffset;
      }
      // At identical timestamps:
      // If same pitch: place Note Off before Note On
      if (a.ev.note !== undefined && a.ev.note === b.ev.note) {
        if (a.ev.type === 'note_off' && b.ev.type === 'note_on') return -1;
        if (a.ev.type === 'note_on' && b.ev.type === 'note_off') return 1;
      }
      // For different pitches (Legato transition): Note On before Note Off so hardware synth triggers smooth Legato glide
      if (a.ev.type === 'note_on' && b.ev.type === 'note_off') return -1;
      if (a.ev.type === 'note_off' && b.ev.type === 'note_on') return 1;

      return a.idx - b.idx;
    });

    this.sortedEvents = indexed.map((item) => item.ev);

    this.bpm = Math.max(
      40,
      Math.min(240, Math.round(overrideBpm ?? preset.bpm ?? this.bpm ?? 112))
    );
    const maxEventBeat = this.sortedEvents.reduce((m, ev) => Math.max(m, ev.beatOffset), 0);
    this.lengthBeats = Math.max(0.5, preset.lengthBeats || maxEventBeat || 4);
    this.currentBeat = 0;
    this.nextEventIndex = 0;
    this.lastTickTimeMs = performance.now();
    this.isPlaying = true;

    // Fire beat 0 events immediately
    this.processBeatWindow(0.0001);

    this.tickTimer = window.setInterval(() => {
      this.tick();
    }, 6);

    this.notify();
  }

  public stopSolo() {
    if (this.tickTimer !== null) {
      window.clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    this.isPlaying = false;
    this.currentBeat = 0;
    this.nextEventIndex = 0;

    // Cleanly release active notes, sustain (if engaged), and pitch bend center — NEVER CC#121
    this.flushActiveNotes(true, true);

    this.activePreset = null;
    this.notify();
  }

  private dispatchSoloEvent(ev: SoloMidiEvent) {
    if (!this.activePreset) return;
    const ch = this.activePlayChannel;
    const chIdx = ch - 1;
    const semitoneShift = this.octaveShift * 12;

    if (ev.type === 'note_on' && typeof ev.note === 'number') {
      const note = this.clampNote(ev.note + semitoneShift);
      const vel = Math.max(1, Math.min(127, Math.round(ev.velocity ?? 108)));
      const key = `${ch}:${note}`;

      if (this.activeNotes.has(key)) {
        midiEngine.sendRaw(
          [0x80 | chIdx, note, 0],
          `Solo Note Off (Re-strike): Key ${note} [Ch ${ch}]`,
          'note_off',
          ch
        );
      }

      this.activeNotes.set(key, { channel: ch, note });
      midiEngine.sendRaw(
        [0x90 | chIdx, note, vel],
        `Solo Note On: Key ${note} Vel ${vel} [Ch ${ch}]`,
        'note_on',
        ch
      );
    } else if (ev.type === 'note_off' && typeof ev.note === 'number') {
      const note = this.clampNote(ev.note + semitoneShift);
      const key = `${ch}:${note}`;
      this.activeNotes.delete(key);
      midiEngine.sendRaw(
        [0x80 | chIdx, note, 0],
        `Solo Note Off: Key ${note} [Ch ${ch}]`,
        'note_off',
        ch
      );
    } else if (ev.type === 'pitch_bend' && typeof ev.value === 'number') {
      const raw14 = Math.max(0, Math.min(16383, Math.round(ev.value)));
      if (raw14 === 8192) {
        this.pitchBentChannels.delete(ch);
      } else {
        this.pitchBentChannels.add(ch);
      }
      const lsb = raw14 & 0x7F;
      const msb = (raw14 >> 7) & 0x7F;
      midiEngine.sendRaw(
        [0xE0 | chIdx, lsb, msb],
        `Solo Pitch Bend: ${raw14} [Ch ${ch}]`,
        'system',
        ch
      );
    } else if (ev.type === 'cc' || ev.type === 'modulation') {
      const controller = ev.type === 'modulation' ? 1 : this.clamp7(ev.controller ?? 1);
      if (!ALLOWED_SOLO_CCS.has(controller)) return;
      const val = this.clamp7(ev.value ?? 0);
      if (controller === 64) {
        if (val >= 64) {
          this.sustainedChannels.add(ch);
        } else {
          this.sustainedChannels.delete(ch);
        }
      }
      midiEngine.sendRaw(
        [0xB0 | chIdx, controller, val],
        `Solo CC #${controller} = ${val} [Ch ${ch}]`,
        'cc',
        ch
      );
    } else if (ev.type === 'program_change') {
      const program = this.clamp7(ev.program ?? ev.value ?? 0);
      midiEngine.sendRaw(
        [0xC0 | chIdx, program],
        `Solo Program Change: ${program} [Ch ${ch}]`,
        'pc',
        ch
      );
    }
  }

  private processBeatWindow(targetBeat: number) {
    if (!this.activePreset) return;

    while (
      this.nextEventIndex < this.sortedEvents.length &&
      this.sortedEvents[this.nextEventIndex].beatOffset <= targetBeat
    ) {
      const ev = this.sortedEvents[this.nextEventIndex];
      this.nextEventIndex++;
      this.dispatchSoloEvent(ev);
    }
  }

  private tick() {
    if (!this.isPlaying || !this.activePreset) return;

    const now = performance.now();
    const dtMs = Math.max(0, now - this.lastTickTimeMs);
    this.lastTickTimeMs = now;

    const dtBeats = (dtMs / 1000) * (this.bpm / 60);
    this.currentBeat += dtBeats;

    if (this.currentBeat >= this.lengthBeats) {
      this.processBeatWindow(this.lengthBeats + 0.05);

      if (this.isLooping) {
        const nextWrappedBeat = this.currentBeat % this.lengthBeats;
        this.currentBeat = nextWrappedBeat;
        this.nextEventIndex = 0;

        // Release dangling notes/sustain at loop wrap cleanly without touching Tashreeq or sending CC#121
        this.flushActiveNotes(false, true);

        this.processBeatWindow(nextWrappedBeat + 0.0001);
        this.notify();
        return;
      } else {
        this.stopSolo();
        return;
      }
    }

    this.processBeatWindow(this.currentBeat);
    this.notify();
  }

  // =========================================================================
  // PURE MIDI SOLO + SOUND & FX RECORDING
  // - Strictly listens ONLY to the selected Solo Channel (default Ch 1 / Upper 1)
  // - Ignores Bass, Drums, Arranger, and all other channels (e.g. Ch 2..16)
  // - Records ONLY: Note On, Note Off, smooth Pitch Bend (0xE0), Program Change (0xC0),
  //   and Solo Sound/FX CCs: Bank Select (CC0/32), Mod (CC1), Vol (CC7), Expr (CC11),
  //   Sustain (CC64), Reverb (CC91), Chorus (CC93).
  // - Never captures CC#121, RPN/NRPN, SysEx, or Clock/Active Sensing.
  // =========================================================================
  private handleIncomingRawBytes = (bytes: number[], fallbackChannel: number) => {
    if (!this.isRecording || !bytes || bytes.length === 0) return;

    // Strip 0xF8 (Clock) & 0xFE (Active Sensing) if interleaved
    const cleanBytes = bytes.filter((b) => {
      const v = b & 0xFF;
      return v !== 0xF8 && v !== 0xFE;
    });
    if (cleanBytes.length === 0) return;

    const status = cleanBytes[0] & 0xFF;
    // Ignore System Common / Real-Time / SysEx (>= 0xF0)
    if (status < 0x80 || status >= 0xF0) return;

    const cmd = status & 0xF0;
    const ch = this.clampChannel((status & 0x0F) + 1, fallbackChannel);

    // Strictly ignore Bass, Drums, and Accompaniment channels (any channel !== recordChannel)
    if (ch !== this.recordChannel) return;

    const d1 = (cleanBytes[1] ?? 0) & 0x7F;
    const d2 = (cleanBytes[2] ?? 0) & 0x7F;

    const isNoteOn = cmd === 0x90 && d2 > 0;
    const isNoteOff = cmd === 0x80 || (cmd === 0x90 && d2 === 0);
    const isPitchBend = cmd === 0xE0;
    const isProgramChange = cmd === 0xC0;
    const isAllowedCC = cmd === 0xB0 && ALLOWED_SOLO_CCS.has(d1);

    if (!isNoteOn && !isNoteOff && !isPitchBend && !isProgramChange && !isAllowedCC) {
      return;
    }

    const now = performance.now();
    if (this.recordStartMs === null) {
      if (isNoteOff) return;
      this.recordStartMs = now;
    }

    const elapsedSec = Math.max(0, (now - this.recordStartMs) / 1000);
    const beatOffset = Number((elapsedSec * (this.recordBpm / 60)).toFixed(4));

    if (isNoteOn) {
      const note = d1 & 0x7F;
      const vel = Math.max(1, Math.min(127, d2));
      // Deduplicate rapid accidental double trigger on the exact same pitch if delta is < 25ms (0.04 beats)
      const lastEv = this.recordedEvents[this.recordedEvents.length - 1];
      if (
        lastEv &&
        lastEv.type === 'note_on' &&
        lastEv.note === note &&
        Math.abs(beatOffset - lastEv.beatOffset) < 0.04
      ) {
        return;
      }
      this.recordedHeldNotes.set(`${ch}:${note}`, { channel: ch, note });
      this.recordedNoteCount++;
      this.recordedEvents.push({
        beatOffset,
        type: 'note_on',
        channel: ch,
        note,
        velocity: vel,
      });
    } else if (isNoteOff) {
      const note = d1 & 0x7F;
      this.recordedHeldNotes.delete(`${ch}:${note}`);
      this.recordedEvents.push({
        beatOffset,
        type: 'note_off',
        channel: ch,
        note,
        velocity: 0,
      });
    } else if (isPitchBend) {
      const val14 = ((d2 & 0x7F) << 7) | (d1 & 0x7F);
      this.recordedBendCount++;
      this.recordedEvents.push({
        beatOffset,
        type: 'pitch_bend',
        channel: ch,
        value: val14,
      });
    } else if (isAllowedCC) {
      if (d1 === 64) {
        this.recordedSustained = d2 >= 64;
      } else if (d1 === 0) {
        this.recordedSoundSnapshot = {
          ...(this.recordedSoundSnapshot ?? { channel: ch, msb: 0, lsb: 0, pc: 0, routingMode: 'direct_channel' }),
          msb: d2,
        };
      } else if (d1 === 32) {
        this.recordedSoundSnapshot = {
          ...(this.recordedSoundSnapshot ?? { channel: ch, msb: 0, lsb: 0, pc: 0, routingMode: 'direct_channel' }),
          lsb: d2,
        };
      }
      this.recordedFxCount++;
      this.recordedEvents.push({
        beatOffset,
        type: 'cc',
        channel: ch,
        controller: d1,
        value: d2,
      });
    } else if (isProgramChange) {
      this.recordedSoundSnapshot = {
        ...(this.recordedSoundSnapshot ?? { channel: ch, msb: 0, lsb: 0, pc: d1 }),
        channel: ch,
        pc: d1,
        soundName: `Program #${d1 + 1}`,
        routingMode: 'direct_channel',
      };
      this.recordedFxCount++;
      this.recordedEvents.push({
        beatOffset,
        type: 'program_change',
        channel: ch,
        program: d1,
        value: d1,
      });
    }

    this.notify();
  };

  private detachRecordingListener() {
    if (this.unsubRawMidiIn) {
      this.unsubRawMidiIn();
      this.unsubRawMidiIn = null;
    }
  }

  public async startRecording(
    bpm?: number,
    targetChannel: number = DEFAULT_PURE_SOLO_CHANNEL
  ): Promise<void> {
    if (this.isPlaying) {
      this.stopSolo();
    }

    this.detachRecordingListener();
    this.isRecording = true;
    this.recordChannel = this.clampChannel(targetChannel, DEFAULT_PURE_SOLO_CHANNEL);
    this.recordBpm = Math.max(40, Math.min(240, Math.round(bpm ?? this.bpm ?? 112)));
    this.recordStartMs = null;
    this.recordedEvents = [];
    this.recordedHeldNotes.clear();
    this.recordedSustained = false;
    this.recordedNoteCount = 0;
    this.recordedBendCount = 0;
    this.recordedFxCount = 0;
    this.recordedSoundSnapshot = midiEngine.getActiveSoundSnapshot(this.recordChannel);

    midiEngine.refreshNativeMidiIn();
    if (!midiEngine.getInputs().length && midiEngine.checkMidiSupport()) {
      try {
        await midiEngine.initialize();
      } catch (_) {}
    }

    this.unsubRawMidiIn = midiEngine.subscribeRawMidiIn((bytes, channel) => {
      this.handleIncomingRawBytes(bytes, channel);
    });

    this.notify();
  }

  public stopRecording(customName?: string): AutoSoloPreset | null {
    this.isRecording = false;
    this.detachRecordingListener();

    if (this.recordedEvents.length === 0) {
      this.recordedHeldNotes.clear();
      this.recordedSustained = false;
      this.recordedSoundSnapshot = null;
      this.notify();
      return null;
    }

    const now = performance.now();
    const endBeat =
      this.recordStartMs !== null
        ? Number((((now - this.recordStartMs) / 1000) * (this.recordBpm / 60)).toFixed(4))
        : this.recordedEvents[this.recordedEvents.length - 1].beatOffset + 0.5;

    this.recordedHeldNotes.forEach(({ channel, note }) => {
      this.recordedEvents.push({
        beatOffset: endBeat,
        type: 'note_off',
        channel,
        note,
        velocity: 0,
      });
    });
    this.recordedHeldNotes.clear();

    if (this.recordedSustained) {
      this.recordedEvents.push({
        beatOffset: endBeat,
        type: 'cc',
        channel: this.recordChannel,
        controller: 64,
        value: 0,
      });
      this.recordedSustained = false;
    }

    const capturedEvents = [...this.recordedEvents];
    const firstBeat = capturedEvents[0].beatOffset;
    if (firstBeat > 0.05) {
      for (const ev of capturedEvents) {
        ev.beatOffset = Number((ev.beatOffset - firstBeat).toFixed(4));
      }
    }

    const lastEventBeat = capturedEvents[capturedEvents.length - 1].beatOffset;
    // Exact 1:1 true timing without forced quantization
    const exactLength = Math.max(0.5, Number(lastEventBeat.toFixed(4)));

    const latestSnapshot =
      this.recordedSoundSnapshot ??
      midiEngine.getActiveSoundSnapshot(this.recordChannel) ?? {
        channel: this.recordChannel,
        msb: 0,
        lsb: 0,
        pc: 0,
        routingMode: 'direct_channel' as const,
      };

    const lockedSound: LockedSoloSound = {
      ...latestSnapshot,
      enabled: this.lockRecordedSound,
    };

    const preset: AutoSoloPreset = {
      id: `solo_rec_${Date.now()}`,
      name: customName || 'سولو مسجل',
      category: 'recorded',
      channel: this.recordChannel,
      bpm: this.recordBpm,
      lengthBeats: exactLength,
      color: 'crimson',
      events: capturedEvents,
      lockedSound,
    };

    this.recordedEvents = [];
    this.recordedNoteCount = 0;
    this.recordedBendCount = 0;
    this.recordedFxCount = 0;
    this.recordStartMs = null;
    this.recordedSoundSnapshot = null;
    this.notify();
    return preset;
  }

  /**
   * Direct raw MIDI injection helper for testing without hardware attached.
   */
  public ingestRawMidiForTest(bytes: number[], channel: number) {
    this.handleIncomingRawBytes(bytes, channel);
  }
}

export const autoSoloEngine = new AutoSoloEngine();
