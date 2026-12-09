import { midiEngine } from './midiEngine';
import { audioEngine } from './audioEngine';
import { autoBassEngine } from './autoBassEngine';
import {
  MasteringState,
  MasteringPreset,
  FACTORY_MASTERING_PRESETS,
  MASTERING_STORAGE_KEYS,
  createDefaultMasteringState,
  sendFullMasteringSuiteMidi,
} from './masteringMidi';

export type MixerTrackId = 'upper1' | 'upper2' | 'upper3' | 'lower' | 'bass' | 'rhythm';

export interface MixerTrackState {
  id: MixerTrackId;
  labelAr: string;
  labelEn: string;
  volume: number; // 0..127 (CC 7)
  prevVolume: number; // saved prior to mute
  pan: number; // 0..127 (CC 10, 64 = Center)
  muted: boolean;
}

export interface MidiControlSuiteState {
  tracks: Record<MixerTrackId, MixerTrackState>;
  cutoff: number; // CC 74 (0..127, 64 = neutral)
  resonance: number; // CC 71 (0..127, 64 = neutral)
  transpose: number; // -12..+12 semitones
  octave: number; // -2..+2
  tempoBpm: number; // 40..240 BPM
}

const SUITE_STORAGE_KEY = 'korg_midi_control_suite_v1';
export const CONTROL_SUITE_SYNC_EVENT = 'korg-control-suite-sync';
export const MASTERING_SYNC_EVENT = 'korg-mastering-sync';
export const PITCH_MOD_RESET_EVENT = 'korg-pitch-mod-reset';

const clamp7 = (v: number): number => Math.max(0, Math.min(127, Math.round(v)));

function createDefaultTracks(): Record<MixerTrackId, MixerTrackState> {
  return {
    upper1: {
      id: 'upper1',
      labelAr: 'Upper 1 (الرئيسي)',
      labelEn: 'Upper 1 (Lead)',
      volume: 108,
      prevVolume: 108,
      pan: 64,
      muted: false,
    },
    upper2: {
      id: 'upper2',
      labelAr: 'Upper 2 (مصاحب)',
      labelEn: 'Upper 2 (Layer)',
      volume: 92,
      prevVolume: 92,
      pan: 64,
      muted: false,
    },
    upper3: {
      id: 'upper3',
      labelAr: 'Upper 3 (طبقة)',
      labelEn: 'Upper 3 (Harm)',
      volume: 78,
      prevVolume: 78,
      pan: 64,
      muted: false,
    },
    lower: {
      id: 'lower',
      labelAr: 'Lower (اليسار)',
      labelEn: 'Lower (Left)',
      volume: 95,
      prevVolume: 95,
      pan: 64,
      muted: false,
    },
    bass: {
      id: 'bass',
      labelAr: 'الباص (Bass)',
      labelEn: 'Bass (Ch 5)',
      volume: 100,
      prevVolume: 100,
      pan: 64,
      muted: false,
    },
    rhythm: {
      id: 'rhythm',
      labelAr: 'الإيقاع (Rhythm)',
      labelEn: 'Rhythm (Drums)',
      volume: 105,
      prevVolume: 105,
      pan: 64,
      muted: false,
    },
  };
}

function createDefaultSuiteState(): MidiControlSuiteState {
  return {
    tracks: createDefaultTracks(),
    cutoff: 64,
    resonance: 64,
    transpose: 0,
    octave: 0,
    tempoBpm: 118,
  };
}

function loadInitialSuiteState(): MidiControlSuiteState {
  const defaults = createDefaultSuiteState();
  try {
    const raw = localStorage.getItem(SUITE_STORAGE_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<MidiControlSuiteState>;
    const mergedTracks = { ...defaults.tracks };
    if (parsed.tracks && typeof parsed.tracks === 'object') {
      (Object.keys(defaults.tracks) as MixerTrackId[]).forEach((id) => {
        const saved = parsed.tracks?.[id];
        if (saved) {
          mergedTracks[id] = {
            ...defaults.tracks[id],
            volume: clamp7(Number(saved.volume ?? defaults.tracks[id].volume)),
            prevVolume: clamp7(Number(saved.prevVolume ?? defaults.tracks[id].prevVolume)),
            pan: clamp7(Number(saved.pan ?? 64)),
            muted: Boolean(saved.muted),
          };
        }
      });
    }
    return {
      tracks: mergedTracks,
      cutoff: clamp7(Number(parsed.cutoff ?? 64)),
      resonance: clamp7(Number(parsed.resonance ?? 64)),
      transpose: Math.max(-12, Math.min(12, Math.round(Number(parsed.transpose ?? 0)))),
      octave: Math.max(-2, Math.min(2, Math.round(Number(parsed.octave ?? 0)))),
      tempoBpm: Math.max(40, Math.min(240, Math.round(Number(parsed.tempoBpm ?? 118)))),
    };
  } catch {
    return defaults;
  }
}

let suiteState: MidiControlSuiteState = loadInitialSuiteState();
const listeners = new Set<() => void>();

function saveAndEmit(): void {
  try {
    localStorage.setItem(SUITE_STORAGE_KEY, JSON.stringify(suiteState));
  } catch {}
  listeners.forEach((cb) => {
    try {
      cb();
    } catch {}
  });
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(CONTROL_SUITE_SYNC_EVENT));
    } catch {}
  }
}

export function getTrackMidiChannel(trackId: MixerTrackId): number {
  const chs = midiEngine.getChannels();
  switch (trackId) {
    case 'upper1':
      return Math.max(1, Math.min(16, chs.upper1 || 1));
    case 'upper2':
      return Math.max(1, Math.min(16, chs.upper2 || 2));
    case 'upper3':
      return Math.max(1, Math.min(16, chs.upper3 || 3));
    case 'lower':
      return Math.max(1, Math.min(16, chs.lower || 4));
    case 'bass':
      return 5;
    case 'rhythm':
      return 10;
  }
}

function getPlayingLayerChannels(): number[] {
  const chs = midiEngine.getChannels();
  return Array.from(
    new Set([
      Math.max(1, Math.min(15, chs.upper1 || 1)),
      Math.max(1, Math.min(15, chs.upper2 || 2)),
      Math.max(1, Math.min(15, chs.upper3 || 3)),
      Math.max(1, Math.min(15, chs.lower || 4)),
    ])
  );
}

export function getMidiControlSuiteState(): MidiControlSuiteState {
  return {
    ...suiteState,
    tracks: {
      upper1: { ...suiteState.tracks.upper1 },
      upper2: { ...suiteState.tracks.upper2 },
      upper3: { ...suiteState.tracks.upper3 },
      lower: { ...suiteState.tracks.lower },
      bass: { ...suiteState.tracks.bass },
      rhythm: { ...suiteState.tracks.rhythm },
    },
  };
}

export function subscribeMidiControlSuite(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function setMixerTrackVolume(trackId: MixerTrackId, volume0To127: number, syncAudio = true): MixerTrackState {
  const safeVol = clamp7(volume0To127);
  const ch = getTrackMidiChannel(trackId);
  const current = suiteState.tracks[trackId];
  const updated: MixerTrackState = {
    ...current,
    volume: safeVol,
    prevVolume: safeVol > 0 ? safeVol : current.prevVolume || 100,
    muted: safeVol === 0,
  };
  suiteState = {
    ...suiteState,
    tracks: {
      ...suiteState.tracks,
      [trackId]: updated,
    },
  };
  midiEngine.sendPartControl(ch, 'volume', safeVol);
  if (syncAudio && trackId === 'upper1' && audioEngine.isInternalAudioAllowed()) {
    audioEngine.setMasterVolume(safeVol / 127);
  }
  saveAndEmit();
  return updated;
}

export function adjustMixerTrackVolume(trackId: MixerTrackId, delta: number): MixerTrackState {
  const current = suiteState.tracks[trackId];
  const base = current.muted && delta > 0 ? Math.max(40, current.prevVolume - 15) : current.volume;
  return setMixerTrackVolume(trackId, clamp7(base + delta));
}

export function setMixerTrackMute(trackId: MixerTrackId, muted: boolean): MixerTrackState {
  const ch = getTrackMidiChannel(trackId);
  const current = suiteState.tracks[trackId];
  if (muted) {
    const savedPrev = current.volume > 0 ? current.volume : current.prevVolume || 100;
    const updated: MixerTrackState = {
      ...current,
      muted: true,
      prevVolume: savedPrev,
      volume: 0,
    };
    suiteState = {
      ...suiteState,
      tracks: { ...suiteState.tracks, [trackId]: updated },
    };
    midiEngine.sendPartControl(ch, 'volume', 0);
    if (trackId === 'upper1' && audioEngine.isInternalAudioAllowed()) audioEngine.setMasterVolume(0);
    saveAndEmit();
    return updated;
  } else {
    const restoreVol = current.prevVolume > 0 ? current.prevVolume : 100;
    const updated: MixerTrackState = {
      ...current,
      muted: false,
      volume: restoreVol,
    };
    suiteState = {
      ...suiteState,
      tracks: { ...suiteState.tracks, [trackId]: updated },
    };
    midiEngine.sendPartControl(ch, 'volume', restoreVol);
    if (trackId === 'upper1' && audioEngine.isInternalAudioAllowed()) audioEngine.setMasterVolume(restoreVol / 127);
    saveAndEmit();
    return updated;
  }
}

export function setMixerTrackPan(trackId: MixerTrackId, pan0To127: number): MixerTrackState {
  const safePan = clamp7(pan0To127);
  const ch = getTrackMidiChannel(trackId);
  const current = suiteState.tracks[trackId];
  const updated: MixerTrackState = {
    ...current,
    pan: safePan,
  };
  suiteState = {
    ...suiteState,
    tracks: { ...suiteState.tracks, [trackId]: updated },
  };
  midiEngine.sendPartControl(ch, 'pan', safePan);
  saveAndEmit();
  return updated;
}

export function resetAllMixerTracks(): void {
  const defs = createDefaultTracks();
  suiteState = {
    ...suiteState,
    tracks: defs,
  };
  (Object.keys(defs) as MixerTrackId[]).forEach((id) => {
    const ch = getTrackMidiChannel(id);
    midiEngine.sendPartControl(ch, 'volume', defs[id].volume);
    midiEngine.sendPartControl(ch, 'pan', 64);
  });
  if (audioEngine.isInternalAudioAllowed()) {
    audioEngine.setMasterVolume(defs.upper1.volume / 127);
  }
  saveAndEmit();
}

function readStoredMasteringState(): MasteringState {
  try {
    const raw = localStorage.getItem(MASTERING_STORAGE_KEYS.STATE);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MasteringState>;
      const def = createDefaultMasteringState();
      if (Array.isArray(parsed.bands) && parsed.bands.length === 7 && parsed.maxxAudio) {
        return {
          masterEqEnabled: parsed.masterEqEnabled ?? true,
          bands: parsed.bands.map((b, i) => ({
            ...def.bands[i],
            ...b,
            defaultFreqHz: def.bands[i].defaultFreqHz,
          })),
          maxxAudio: { ...def.maxxAudio, ...parsed.maxxAudio },
        };
      }
    }
  } catch {}
  return createDefaultMasteringState();
}

function writeAndNotifyMasteringState(next: MasteringState, presetId?: string): void {
  try {
    localStorage.setItem(MASTERING_STORAGE_KEYS.STATE, JSON.stringify(next));
    if (presetId) {
      localStorage.setItem(MASTERING_STORAGE_KEYS.ACTIVE_PRESET, presetId);
    }
  } catch {}
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(MASTERING_SYNC_EVENT));
    } catch {}
  }
}

export function setFilterCutoffAndResonance(options: {
  cutoff?: number;
  resonance?: number;
  deltaCutoff?: number;
  deltaResonance?: number;
}): { cutoff: number; resonance: number } {
  const nextCutoff =
    options.cutoff !== undefined
      ? clamp7(options.cutoff)
      : clamp7(suiteState.cutoff + (options.deltaCutoff ?? 0));
  const nextRes =
    options.resonance !== undefined
      ? clamp7(options.resonance)
      : clamp7(suiteState.resonance + (options.deltaResonance ?? 0));

  suiteState = {
    ...suiteState,
    cutoff: nextCutoff,
    resonance: nextRes,
  };

  const channels = getPlayingLayerChannels();
  for (const ch of channels) {
    const status = 0xb0 | ((ch - 1) & 0x0f);
    midiEngine.sendRaw([status, 74, nextCutoff], `[Ch ${ch}] Filter Cutoff (CC#74=${nextCutoff})`, 'cc', ch);
    midiEngine.sendRaw([status, 71, nextRes], `[Ch ${ch}] Filter Resonance (CC#71=${nextRes})`, 'cc', ch);
  }

  // Sync MaxxTreble inside Mastering UI
  const mastering = readStoredMasteringState();
  const treblePct = Math.max(0, Math.min(100, Math.round((nextCutoff / 127) * 100)));
  writeAndNotifyMasteringState(
    {
      ...mastering,
      maxxAudio: {
        ...mastering.maxxAudio,
        enabled: true,
        maxxTreble: treblePct,
      },
    },
    'custom_unsaved'
  );

  saveAndEmit();
  return { cutoff: nextCutoff, resonance: nextRes };
}

export function setEffectsReverbAndChorus(options: {
  reverb?: number;
  chorus?: number;
  deltaReverb?: number;
  deltaChorus?: number;
  dry?: boolean;
}): { reverbCc: number; chorusCc: number } {
  const mastering = readStoredMasteringState();
  const curRevCc = clamp7(((mastering.maxxAudio.maxxReverb ?? 40) / 100) * 127);
  const curChoCc = clamp7(((mastering.maxxAudio.maxxStereo ?? 40) / 100) * 127);

  let nextRevCc = curRevCc;
  let nextChoCc = curChoCc;

  if (options.dry) {
    nextRevCc = 0;
    nextChoCc = 0;
  } else {
    if (options.reverb !== undefined) nextRevCc = clamp7(options.reverb);
    else if (options.deltaReverb !== undefined) nextRevCc = clamp7(curRevCc + options.deltaReverb);

    if (options.chorus !== undefined) nextChoCc = clamp7(options.chorus);
    else if (options.deltaChorus !== undefined) nextChoCc = clamp7(curChoCc + options.deltaChorus);
  }

  const channels = getPlayingLayerChannels();
  for (const ch of channels) {
    if (options.dry || options.reverb !== undefined || options.deltaReverb !== undefined) {
      midiEngine.sendPartControl(ch, 'reverb', nextRevCc);
    }
    if (options.dry || options.chorus !== undefined || options.deltaChorus !== undefined) {
      midiEngine.sendPartControl(ch, 'chorus', nextChoCc);
    }
  }

  const revPct = Math.round((nextRevCc / 127) * 100);
  const choPct = Math.round((nextChoCc / 127) * 100);

  writeAndNotifyMasteringState(
    {
      ...mastering,
      maxxAudio: {
        ...mastering.maxxAudio,
        enabled: options.dry ? mastering.maxxAudio.enabled : true,
        maxxReverb: revPct,
        maxxStereo: choPct,
      },
    },
    'custom_unsaved'
  );

  saveAndEmit();
  return { reverbCc: nextRevCc, chorusCc: nextChoCc };
}

export function applyMasteringPresetById(presetId: string): MasteringPreset {
  const preset =
    FACTORY_MASTERING_PRESETS.find((p) => p.id === presetId) || FACTORY_MASTERING_PRESETS[0];
  const cloned: MasteringState = {
    masterEqEnabled: preset.state.masterEqEnabled,
    bands: preset.state.bands.map((b) => ({ ...b })),
    maxxAudio: { ...preset.state.maxxAudio },
  };
  writeAndNotifyMasteringState(cloned, preset.id);
  sendFullMasteringSuiteMidi(cloned);
  saveAndEmit();
  return preset;
}

export function restoreDefaultFxAndAudio(): MasteringPreset {
  suiteState = {
    ...suiteState,
    cutoff: 64,
    resonance: 64,
  };
  const channels = getPlayingLayerChannels();
  for (const ch of channels) {
    const status = 0xb0 | ((ch - 1) & 0x0f);
    midiEngine.sendRaw([status, 74, 64], `[Ch ${ch}] Restore FX Cutoff (CC#74=64)`, 'cc', ch);
    midiEngine.sendRaw([status, 71, 64], `[Ch ${ch}] Restore FX Resonance (CC#71=64)`, 'cc', ch);
    midiEngine.sendRaw([status, 72, 64], `[Ch ${ch}] Restore FX Release (CC#72=64)`, 'cc', ch);
    midiEngine.sendRaw([status, 73, 64], `[Ch ${ch}] Restore FX Attack (CC#73=64)`, 'cc', ch);
    midiEngine.sendPartControl(ch, 'reverb', 40);
    midiEngine.sendPartControl(ch, 'chorus', 20);
    midiEngine.sendRaw([status, 11, 127], `[Ch ${ch}] Restore FX Expression (CC#11=127)`, 'cc', ch);
  }
  return applyMasteringPresetById('default_preset');
}

export function setGlobalTransposeValue(semitones: number): number {
  const clamped = Math.max(-12, Math.min(12, Math.round(semitones)));
  suiteState = { ...suiteState, transpose: clamped };
  midiEngine.sendTranspose(clamped);
  saveAndEmit();
  return clamped;
}

export function adjustGlobalTransposeValue(delta: number): number {
  return setGlobalTransposeValue(suiteState.transpose + delta);
}

export function setGlobalOctaveValue(octave: number): number {
  const clamped = Math.max(-2, Math.min(2, Math.round(octave)));
  suiteState = { ...suiteState, octave: clamped };
  midiEngine.sendRpnOctaveBurst(clamped);
  saveAndEmit();
  return clamped;
}

export function adjustGlobalOctaveValue(delta: number): number {
  return setGlobalOctaveValue(suiteState.octave + delta);
}

export function setTempoBpmValue(bpm: number, activeBrand: 'korg' | 'yamaha' = 'korg'): number {
  const clamped = Math.max(40, Math.min(240, Math.round(bpm)));
  suiteState = { ...suiteState, tempoBpm: clamped };
  if (audioEngine.isInternalAudioAllowed()) {
    audioEngine.setTempo(clamped);
  }
  autoBassEngine.setBpm(clamped);

  if (activeBrand === 'yamaha') {
    const usPerBeat = Math.round(60_000_000 / clamped);
    const t1 = (usPerBeat >> 21) & 0x7f;
    const t2 = (usPerBeat >> 14) & 0x7f;
    const t3 = (usPerBeat >> 7) & 0x7f;
    const t4 = usPerBeat & 0x7f;
    midiEngine.sendRaw(
      [0xf0, 0x43, 0x7e, 0x01, t1, t2, t3, t4, 0xf7],
      `Yamaha Tempo = ${clamped} BPM`,
      'sysex'
    );
  } else {
    midiEngine.sendArrangerCommand('tap_tempo');
  }

  saveAndEmit();
  return clamped;
}

export function adjustTempoBpmValue(delta: number, activeBrand: 'korg' | 'yamaha' = 'korg'): number {
  return setTempoBpmValue(suiteState.tempoBpm + delta, activeBrand);
}

export function resetPitchBendAndModulation(): void {
  const upper1Ch = midiEngine.getChannels().upper1 || 1;
  midiEngine.sendPitchBend(0, upper1Ch, true, 8192);
  midiEngine.sendModulation(0, upper1Ch, true);
  if (audioEngine.isInternalAudioAllowed()) {
    audioEngine.setPitchBend(0, 2);
  }
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(PITCH_MOD_RESET_EVENT));
    } catch {}
  }
}

export interface MidiDiagnosticReport {
  hasOutput: boolean;
  outputNames: string[];
  inputNames: string[];
  sysexEnabled: boolean;
  inquirySent: boolean;
  capturedSysExCount: number;
}

/**
 * Smart MIDI Diagnostics & Deep Cleaner:
 * 1. Sends CC#123 (All Notes Off) across all 16 channels (Ch 1..16)
 * 2. Resets stuck filters & effects (Sustain CC#64=0, Mod CC#1=0, Cutoff CC#74=64, Resonance CC#71=64, Reverb CC#91=0, Chorus CC#93=0, Pitch Bend=8192)
 *    strictly WITHOUT altering Scale Tuning / Tashreeq or channel routing.
 * 3. Sends Universal MIDI SysEx Device Inquiry (F0 7E 7F 06 01 F7).
 */
export function runSmartMidiDiagnosticsAndClean(): MidiDiagnosticReport {
  for (let ch = 1; ch <= 16; ch++) {
    const statusCc = 0xb0 | ((ch - 1) & 0x0f);
    const statusPb = 0xe0 | ((ch - 1) & 0x0f);
    midiEngine.sendRaw([statusCc, 123, 0], `[Cleaner Ch ${ch}] All Notes Off (CC#123)`, 'cc', ch);
    midiEngine.sendRaw([statusCc, 64, 0], `[Cleaner Ch ${ch}] Sustain Off (CC#64)`, 'cc', ch);
    midiEngine.sendRaw([statusCc, 1, 0], `[Cleaner Ch ${ch}] Modulation Reset (CC#1)`, 'cc', ch);
    midiEngine.sendRaw([statusCc, 74, 64], `[Cleaner Ch ${ch}] Cutoff Neutral (CC#74)`, 'cc', ch);
    midiEngine.sendRaw([statusCc, 71, 64], `[Cleaner Ch ${ch}] Resonance Neutral (CC#71)`, 'cc', ch);
    midiEngine.sendRaw([statusCc, 91, 0], `[Cleaner Ch ${ch}] Reverb Clear (CC#91)`, 'cc', ch);
    midiEngine.sendRaw([statusCc, 93, 0], `[Cleaner Ch ${ch}] Chorus Clear (CC#93)`, 'cc', ch);
    midiEngine.sendRaw([statusPb, 0x00, 0x40], `[Cleaner Ch ${ch}] Pitch Bend Center (8192)`, 'system', ch);
  }

  // Universal MIDI SysEx Device Inquiry
  midiEngine.sendRaw(
    [0xf0, 0x7e, 0x7f, 0x06, 0x01, 0xf7],
    'MIDI Device Inquiry SysEx (F0 7E 7F 06 01 F7)',
    'sysex'
  );

  // Sync local filter/effects/pitch UI cleanly (without touching Tashreeq!)
  suiteState = {
    ...suiteState,
    cutoff: 64,
    resonance: 64,
  };
  const mastering = readStoredMasteringState();
  writeAndNotifyMasteringState(
    {
      ...mastering,
      maxxAudio: {
        ...mastering.maxxAudio,
        maxxReverb: 0,
        maxxStereo: 0,
      },
    },
    'custom_unsaved'
  );
  if (typeof window !== 'undefined') {
    try {
      window.dispatchEvent(new CustomEvent(PITCH_MOD_RESET_EVENT));
    } catch {}
  }
  saveAndEmit();

  const outputs = midiEngine.getOutputs();
  const inputs = midiEngine.getInputs();
  return {
    hasOutput: midiEngine.hasConnectedOutput(),
    outputNames: outputs.map((o) => o.name),
    inputNames: inputs.map((i) => i.name),
    sysexEnabled: midiEngine.isSysExEnabled(),
    inquirySent: true,
    capturedSysExCount: midiEngine.getCapturedSysEx().length,
  };
}
