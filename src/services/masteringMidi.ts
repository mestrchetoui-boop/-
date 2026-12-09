import { midiEngine } from './midiEngine';

export interface EqBandState {
  id: number;
  label: string;
  defaultFreqHz: number;
  freqHz: number;
  gainDb: number; // -12.0 .. +12.0
  q: number; // 0.4 .. 10.0
  enabled: boolean;
}

export interface MaxxAudioState {
  enabled: boolean;
  maxxBass: number; // 0 .. 100
  maxxTreble: number; // 0 .. 100
  maxxStereo: number; // 0 .. 100
  maxxReverb: number; // 0 .. 100 (MAXX REVERB / SPACE -> CC#91)
  maxxVolume: number; // 0 .. 100
  inputTrimDb: number; // -12 .. +12
  outputDb: number; // -12 .. +12
  limiterEnabled: boolean;
}

export interface MasteringState {
  masterEqEnabled: boolean;
  bands: EqBandState[];
  maxxAudio: MaxxAudioState;
}

export const KORG_PA_EQ_FREQS = [43, 76, 215, 575, 2734, 6502, 15464] as const;

export function createDefaultEqBands(): EqBandState[] {
  return KORG_PA_EQ_FREQS.map((freqHz, idx) => ({
    id: idx + 1,
    label: `Band ${idx + 1}`,
    defaultFreqHz: freqHz,
    freqHz,
    gainDb: 0,
    q: idx === 0 || idx === 6 ? 0.7 : 1.4,
    enabled: true,
  }));
}

export function createDefaultMasteringState(): MasteringState {
  return {
    masterEqEnabled: true,
    bands: createDefaultEqBands(),
    maxxAudio: {
      enabled: true,
      maxxBass: 35,
      maxxTreble: 30,
      maxxStereo: 40,
      maxxReverb: 40,
      maxxVolume: 35,
      inputTrimDb: 0,
      outputDb: 0,
      limiterEnabled: true,
    },
  };
}

export interface MasteringPreset {
  id: string;
  nameAr: string;
  nameEn: string;
  isFactory: boolean;
  state: MasteringState;
}

export const MASTERING_STORAGE_KEYS = {
  STATE: 'korg_global_mastering_state_v1',
  CUSTOM_PRESETS: 'korg_global_mastering_presets_v1',
  ACTIVE_PRESET: 'korg_global_mastering_active_preset_v1',
} as const;

function makeFactoryPresetState(
  gains: [number, number, number, number, number, number, number],
  maxxOverrides?: Partial<MaxxAudioState>,
  qOverrides?: Partial<Record<number, number>>
): MasteringState {
  const base = createDefaultMasteringState();
  return {
    masterEqEnabled: true,
    bands: base.bands.map((b, idx) => ({
      ...b,
      gainDb: gains[idx],
      q: qOverrides?.[idx] ?? b.q,
      enabled: true,
    })),
    maxxAudio: {
      ...base.maxxAudio,
      ...maxxOverrides,
    },
  };
}

export const FACTORY_MASTERING_PRESETS: MasteringPreset[] = [
  {
    id: 'default_preset',
    nameAr: 'Default Preset (الضبط المصنعي KORG)',
    nameEn: 'Default Preset (KORG Flat)',
    isFactory: true,
    state: createDefaultMasteringState(),
  },
  {
    id: 'pa4x_live_stage',
    nameAr: 'Pa3X / Pa4X Live Stage (حفلات لايف)',
    nameEn: 'Pa3X / Pa4X Live Stage',
    isFactory: true,
    state: makeFactoryPresetState(
      [2.5, 3.0, -1.5, -1.0, 2.5, 3.5, 2.0],
      { enabled: true, maxxBass: 52, maxxTreble: 44, maxxStereo: 55, maxxReverb: 45, maxxVolume: 50, limiterEnabled: true }
    ),
  },
  {
    id: 'oriental_taqasim',
    nameAr: 'تقاسيم وعود شرقي (Oriental Warmth)',
    nameEn: 'Oriental Taqasim & Oud',
    isFactory: true,
    state: makeFactoryPresetState(
      [1.0, 1.5, 2.5, 0.5, 3.0, 2.0, 1.5],
      { enabled: true, maxxBass: 38, maxxTreble: 35, maxxStereo: 62, maxxReverb: 58, maxxVolume: 36, limiterEnabled: true }
    ),
  },
  {
    id: 'rai_club_bass',
    nameAr: 'راي وباص قوي (Deep Club & Rai)',
    nameEn: 'Deep Club & Rai Punch',
    isFactory: true,
    state: makeFactoryPresetState(
      [4.5, 5.0, -2.0, -1.5, 2.0, 4.0, 3.0],
      { enabled: true, maxxBass: 74, maxxTreble: 52, maxxStereo: 48, maxxReverb: 32, maxxVolume: 68, limiterEnabled: true }
    ),
  },
  {
    id: 'vocal_clarity',
    nameAr: 'وضوح الصولو والغناء (Studio Clarity)',
    nameEn: 'Studio Vocal & Solo Clarity',
    isFactory: true,
    state: makeFactoryPresetState(
      [-1.0, 0.0, -1.5, 1.5, 3.5, 3.0, 2.5],
      { enabled: true, maxxBass: 28, maxxTreble: 48, maxxStereo: 50, maxxReverb: 38, maxxVolume: 42, limiterEnabled: true }
    ),
  },
  {
    id: 'hall_compensate',
    nameAr: 'توازن القاعات الكبيرة (PA Hall)',
    nameEn: 'Large PA Hall Balance',
    isFactory: true,
    state: makeFactoryPresetState(
      [1.5, 1.0, -3.0, -2.0, 2.0, 3.5, 4.0],
      { enabled: true, maxxBass: 45, maxxTreble: 56, maxxStereo: 40, maxxReverb: 24, maxxVolume: 54, limiterEnabled: true }
    ),
  },
];

const clamp7 = (v: number): number => Math.max(0, Math.min(127, Math.round(v)));

/**
 * Converts dB (-12..+12) to standard MIDI 7-bit byte (centered at 64 = 0dB, 0 = -12dB, 127 = +12dB)
 */
function dbToMidi7(db: number): number {
  const clamped = Math.max(-12, Math.min(12, db));
  return clamp7(64 + (clamped / 12) * 63);
}

/**
 * Returns the active playing channels (Ch 1, Ch 2, Ch 3, Ch 4) while strictly
 * protecting Ch 5 (Auto-Bass) and Ch 16 (Performance/Style control).
 */
function getPlayingChannels(): number[] {
  const chs = midiEngine.getChannels();
  const candidates = [
    chs.upper1 || 1,
    chs.upper2 || 2,
    chs.upper3 || 3,
    chs.lower || 4,
  ];
  const unique = new Set<number>();
  for (const c of candidates) {
    const clamped = Math.max(1, Math.min(15, Math.round(c)));
    if (clamped !== 5) {
      unique.add(clamped);
    }
  }
  return unique.size > 0 ? Array.from(unique) : [1, 2, 3, 4];
}

function sendCcToPlayingChannels(ccNumber: number, value: number, label: string): void {
  const val7 = clamp7(value);
  const channels = getPlayingChannels();
  for (const ch of channels) {
    const status = 0xb0 | ((ch - 1) & 0x0f);
    midiEngine.sendRaw(
      [status, ccNumber & 0x7f, val7],
      `[Ch ${ch}] ${label} (CC#${ccNumber}=${val7})`,
      'cc',
      ch
    );
  }
}

function getBandGroup(bandIndex: number, freqHz: number): 'bass' | 'mid' | 'treble' {
  if (bandIndex <= 1 || freqHz < 140) return 'bass';
  if (bandIndex <= 3 || freqHz < 1500) return 'mid';
  return 'treble';
}

function averageGroupDb(bands: EqBandState[], group: 'bass' | 'mid' | 'treble', masterEqEnabled: boolean): number {
  if (!masterEqEnabled) return 0;
  let sum = 0;
  let count = 0;
  bands.forEach((b, idx) => {
    if (getBandGroup(idx, b.freqHz) === group) {
      sum += b.enabled ? b.gainDb : 0;
      count++;
    }
  });
  return count > 0 ? Math.max(-12, Math.min(12, sum / count)) : 0;
}

function sendBassGroupCc(bassDb: number, bassPercentBoost = 0): void {
  const effDb = Math.max(-12, Math.min(12, bassDb + (bassPercentBoost / 100) * 6));
  const releaseVal = dbToMidi7(effDb); // CC#72 (Release: 0..127)
  const attackVal = clamp7(64 - (effDb / 12) * 38); // CC#73 (Attack: deeper warmth as bass boosts)
  const chorusVal = clamp7(20 + Math.max(0, effDb / 12) * 80 + (bassPercentBoost / 100) * 27); // CC#93 (Chorus depth)

  sendCcToPlayingChannels(72, releaseVal, `MAXX Deep Bass Release (${effDb >= 0 ? '+' : ''}${effDb.toFixed(1)}dB)`);
  sendCcToPlayingChannels(73, attackVal, `MAXX Deep Bass Attack (${effDb >= 0 ? '+' : ''}${effDb.toFixed(1)}dB)`);
  sendCcToPlayingChannels(93, chorusVal, `MAXX Bass Depth Chorus`);
}

function sendMidGroupCc(midDb: number, avgQ = 1.4): void {
  const qBoost = ((Math.max(0.4, Math.min(10, avgQ)) - 1.4) / 8.6) * 14;
  const resonanceVal = clamp7(dbToMidi7(midDb) + qBoost); // CC#71 (Harmonic Content / Resonance 0..127)
  sendCcToPlayingChannels(71, resonanceVal, `MAXX Mid Presence Resonance (${midDb >= 0 ? '+' : ''}${midDb.toFixed(1)}dB)`);
}

function sendTrebleGroupCc(trebleDb: number, treblePercentBoost = 0): void {
  const effDb = Math.max(-12, Math.min(12, trebleDb + (treblePercentBoost / 100) * 6));
  const cutoffVal = dbToMidi7(effDb); // CC#74 (Brightness / Filter Cutoff 0..127)
  sendCcToPlayingChannels(74, cutoffVal, `MAXX Treble Brightness (${effDb >= 0 ? '+' : ''}${effDb.toFixed(1)}dB)`);
}

/**
 * Sends real, immediately audible MIDI Control Change (CC) messages to Korg PA & Yamaha
 * on Ch 1, Ch 2, Ch 3, Ch 4 when any of the 7 EQ bands changes.
 */
export function sendMasterEqBandMidi(
  bandIndex: number,
  band: EqBandState,
  masterEqEnabled: boolean,
  allBands?: EqBandState[]
): void {
  const idx = Math.max(0, Math.min(6, bandIndex));
  const group = getBandGroup(idx, band.freqHz);

  const effectiveGroupDb = allBands
    ? averageGroupDb(allBands, group, masterEqEnabled)
    : masterEqEnabled && band.enabled
      ? band.gainDb
      : 0;

  if (group === 'treble') {
    // 2.7kHz, 6.5kHz, 15kHz -> CC#74 (Brightness / Filter Cutoff 0..127)
    sendTrebleGroupCc(effectiveGroupDb);
  } else if (group === 'mid') {
    // 215Hz, 575Hz -> CC#71 (Harmonic Content / Resonance 0..127)
    sendMidGroupCc(effectiveGroupDb, band.q);
  } else {
    // 43Hz, 76Hz -> CC#72 (Release) + CC#73 (Attack) + CC#93 (Chorus)
    sendBassGroupCc(effectiveGroupDb);
  }
}

/**
 * Sends all 7 EQ band groups immediately using standard MIDI CC on Ch 1..4.
 */
export function sendFullMasterEqMidi(bands: EqBandState[], masterEqEnabled: boolean): void {
  const bassDb = averageGroupDb(bands, 'bass', masterEqEnabled);
  const midDb = averageGroupDb(bands, 'mid', masterEqEnabled);
  const trebleDb = averageGroupDb(bands, 'treble', masterEqEnabled);
  const midAvgQ =
    ((bands[2]?.q ?? 1.4) + (bands[3]?.q ?? 1.4)) / 2;

  sendBassGroupCc(bassDb);
  sendMidGroupCc(midDb, midAvgQ);
  sendTrebleGroupCc(trebleDb);
}

/**
 * Sends Waves MaxxAudio & MAXX REVERB / SPACE parameters via standard audible MIDI CC on Ch 1..4:
 * - MaxxTreble -> CC#74 (Brightness / Filter Cutoff)
 * - MaxxBass -> CC#72 (Release) + CC#73 (Attack) + CC#93 (Chorus)
 * - MaxxStereo -> CC#93 (Chorus Stereo Depth)
 * - MAXX REVERB / SPACE -> CC#91 (Reverb Send Level 0..127)
 * - MaxxVolume / Output -> CC#11 (Expression)
 */
export function sendMaxxAudioMidi(maxx: MaxxAudioState): void {
  if (!maxx.enabled) {
    sendCcToPlayingChannels(74, 64, 'MAXX AUDIO Bypass -> Brightness Neutral');
    sendCcToPlayingChannels(71, 64, 'MAXX AUDIO Bypass -> Resonance Neutral');
    sendCcToPlayingChannels(72, 64, 'MAXX AUDIO Bypass -> Release Neutral');
    sendCcToPlayingChannels(73, 64, 'MAXX AUDIO Bypass -> Attack Neutral');
    sendCcToPlayingChannels(93, 20, 'MAXX AUDIO Bypass -> Chorus Neutral');
    sendCcToPlayingChannels(91, 40, 'MAXX AUDIO Bypass -> Reverb Neutral');
    sendCcToPlayingChannels(11, 127, 'MAXX AUDIO Bypass -> Expression Full');
    return;
  }

  // MaxxTreble (0..100%) -> CC#74 (64..127 boost from neutral)
  const trebleCc = clamp7(56 + (maxx.maxxTreble / 100) * 71);
  sendCcToPlayingChannels(74, trebleCc, `MAXX Treble ${maxx.maxxTreble}%`);

  // MaxxBass (0..100%) -> CC#72 Release + CC#73 Attack
  const bassRel = clamp7(58 + (maxx.maxxBass / 100) * 69);
  const bassAtk = clamp7(68 - (maxx.maxxBass / 100) * 34);
  sendCcToPlayingChannels(72, bassRel, `MAXX Bass Release ${maxx.maxxBass}%`);
  sendCcToPlayingChannels(73, bassAtk, `MAXX Bass Attack ${maxx.maxxBass}%`);

  // MaxxStereo + MaxxBass -> CC#93 Chorus / Stereo Width (0..127)
  const chorusVal = clamp7(((maxx.maxxStereo * 0.75 + maxx.maxxBass * 0.25) / 100) * 127);
  sendCcToPlayingChannels(93, chorusVal, `MAXX Stereo Width ${maxx.maxxStereo}%`);

  // MAXX REVERB / SPACE (0..100%) -> CC#91 Reverb Send Level (0..127)
  const reverbVal = clamp7(((maxx.maxxReverb ?? 40) / 100) * 127);
  sendCcToPlayingChannels(91, reverbVal, `MAXX REVERB / SPACE ${maxx.maxxReverb ?? 40}%`);

  // MaxxVolume + Output Trim -> CC#11 Expression (80..127)
  const outNorm = Math.max(0, Math.min(1, (maxx.outputDb + 12) / 24));
  const expVal = clamp7(82 + (maxx.maxxVolume / 100) * 30 + outNorm * 15);
  sendCcToPlayingChannels(11, expVal, `MAXX Volume/Output`);
}

/**
 * Sends both Master 7-Band EQ and MaxxAudio + Reverb state together via real MIDI CC on Ch 1..4.
 */
export function sendFullMasteringSuiteMidi(state: MasteringState): void {
  sendFullMasterEqMidi(state.bands, state.masterEqEnabled);
  window.setTimeout(() => {
    sendMaxxAudioMidi(state.maxxAudio);
  }, 10);
}

/**
 * Computes acoustic Biquad EQ frequency response (in dB) at a given frequency (Hz)
 * across all enabled bands: Band 1 acts as Low-Shelf, Bands 2..6 as Peaking Bells, Band 7 as High-Shelf.
 */
export function computeTotalEqDbAtFreq(freqHz: number, bands: EqBandState[], masterEqEnabled: boolean): number {
  if (!masterEqEnabled) return 0;
  let totalDb = 0;

  for (let i = 0; i < bands.length; i++) {
    const b = bands[i];
    if (!b.enabled || Math.abs(b.gainDb) < 0.01) continue;

    const f0 = Math.max(20, Math.min(20000, b.freqHz));
    const q = Math.max(0.4, Math.min(10, b.q));
    const gain = b.gainDb;

    if (i === 0) {
      // Low Shelf smooth transition centered at f0
      const ratio = freqHz / f0;
      const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
      const weight = 1 / (1 + Math.pow(ratio, 2 * slope));
      totalDb += gain * weight;
    } else if (i === bands.length - 1) {
      // High Shelf smooth transition centered at f0
      const ratio = f0 / Math.max(1, freqHz);
      const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
      const weight = 1 / (1 + Math.pow(ratio, 2 * slope));
      totalDb += gain * weight;
    } else {
      // Parametric Bell magnitude response in log-frequency space
      const octaves = Math.log2(freqHz / f0);
      const bandwidth = 1 / (0.65 * q);
      const bell = Math.exp(-Math.pow(octaves / bandwidth, 2) * 2.1);
      totalDb += gain * bell;
    }
  }

  return Math.max(-18, Math.min(18, totalDb));
}

export function computeSingleBandDbAtFreq(freqHz: number, band: EqBandState, index: number): number {
  if (!band.enabled || Math.abs(band.gainDb) < 0.01) return 0;
  const f0 = Math.max(20, Math.min(20000, band.freqHz));
  const q = Math.max(0.4, Math.min(10, band.q));
  if (index === 0) {
    const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
    return band.gainDb / (1 + Math.pow(freqHz / f0, 2 * slope));
  }
  if (index === 6) {
    const slope = Math.max(0.6, Math.min(2.4, q * 1.4));
    return band.gainDb / (1 + Math.pow(f0 / Math.max(1, freqHz), 2 * slope));
  }
  const octaves = Math.log2(freqHz / f0);
  const bandwidth = 1 / (0.65 * q);
  return band.gainDb * Math.exp(-Math.pow(octaves / bandwidth, 2) * 2.1);
}
