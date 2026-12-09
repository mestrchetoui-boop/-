import { MidiChannelSettings, NoteName, NoteTuning } from '../types';
import { KORG_MODELS, NOTE_NAMES } from '../data/korgPresets';
import { KeyboardEngineMode } from './korgExtraMidi';
import { midiEngine } from './midiEngine';
import { sendYamahaScaleTuning, YamahaModelId } from './yamahaMidi';

export type SmartModelCategory = 'korg_pa' | 'yamaha' | 'synth';

export type SmartModelId =
  // Korg PA Series
  | 'korg_pa5x'
  | 'korg_pa4x'
  | 'korg_pa3x'
  | 'korg_pa1000'
  | 'korg_pa700'
  | 'korg_pa600'
  | 'korg_pa900'
  | 'korg_pa800'
  | 'korg_pa500'
  | 'korg_pa300'
  // Yamaha Oriental & Arranger
  | 'yamaha_psr_a5000'
  | 'yamaha_genos'
  | 'yamaha_psr_sx'
  | 'yamaha_psr_a3000'
  | 'yamaha_psr_or700'
  // Synthesizers
  | 'synth_kronos'
  | 'synth_m3_triton'
  | 'synth_roland'
  | 'synth_nord';

export interface SmartKeyboardModel {
  id: SmartModelId;
  category: SmartModelCategory;
  label: string;
  shortLabel: string;
  brand: 'korg' | 'yamaha';
  keyboardMode: KeyboardEngineMode;
  korgProfileId: string;
  yamahaModelId?: YamahaModelId;
  protocolSummaryAr: string;
  protocolSummaryEn: string;
  defaultChannels: MidiChannelSettings;
}

export const SMART_MODEL_STORAGE_KEY = 'korg_smart_model_id_v1';

const FACTORY_CHANNELS: MidiChannelSettings = {
  upper1: 1,
  upper2: 2,
  upper3: 3,
  lower: 4,
  arranger: 16,
};

export const SMART_MODELS: SmartKeyboardModel[] = [
  // 1. Korg PA Series
  {
    id: 'korg_pa5x',
    category: 'korg_pa',
    label: 'KORG Pa5X',
    shortLabel: 'Pa5X',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa5x',
    protocolSummaryAr: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa4x',
    category: 'korg_pa',
    label: 'KORG Pa4X',
    shortLabel: 'Pa4X',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa4x',
    protocolSummaryAr: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa3x',
    category: 'korg_pa',
    label: 'KORG Pa3X',
    shortLabel: 'Pa3X',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa4x',
    protocolSummaryAr: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa1000',
    category: 'korg_pa',
    label: 'KORG Pa1000',
    shortLabel: 'Pa1000',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa1000',
    protocolSummaryAr: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa700',
    category: 'korg_pa',
    label: 'KORG Pa700',
    shortLabel: 'Pa700',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa1000',
    protocolSummaryAr: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Keyboard Set Library (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa600',
    category: 'korg_pa',
    label: 'KORG Pa600',
    shortLabel: 'Pa600',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa600',
    protocolSummaryAr: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa900',
    category: 'korg_pa',
    label: 'KORG Pa900',
    shortLabel: 'Pa900',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa600',
    protocolSummaryAr: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa800',
    category: 'korg_pa',
    label: 'KORG Pa800',
    shortLabel: 'Pa800',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa600',
    protocolSummaryAr: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa500',
    category: 'korg_pa',
    label: 'KORG Pa500',
    shortLabel: 'Pa500',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa600',
    protocolSummaryAr: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'korg_pa300',
    category: 'korg_pa',
    label: 'KORG Pa300',
    shortLabel: 'Pa300',
    brand: 'korg',
    keyboardMode: 'pa_series',
    korgProfileId: 'pa600',
    protocolSummaryAr: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    protocolSummaryEn: 'Performance Bank+PC (Ch16) · Scale SysEx (F0 42 30)',
    defaultChannels: { ...FACTORY_CHANNELS },
  },

  // 2. Yamaha Oriental & Arranger
  {
    id: 'yamaha_psr_a5000',
    category: 'yamaha',
    label: 'Yamaha PSR-A5000',
    shortLabel: 'PSR-A5000',
    brand: 'yamaha',
    keyboardMode: 'pa_series',
    korgProfileId: 'general_midi',
    yamahaModelId: 'psr_a5000',
    protocolSummaryAr: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    protocolSummaryEn: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'yamaha_genos',
    category: 'yamaha',
    label: 'Yamaha Genos / Genos 2',
    shortLabel: 'Genos / 2',
    brand: 'yamaha',
    keyboardMode: 'pa_series',
    korgProfileId: 'general_midi',
    yamahaModelId: 'genos',
    protocolSummaryAr: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    protocolSummaryEn: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'yamaha_psr_sx',
    category: 'yamaha',
    label: 'Yamaha PSR-SX900 / SX700 / SX600',
    shortLabel: 'PSR-SX Series',
    brand: 'yamaha',
    keyboardMode: 'pa_series',
    korgProfileId: 'general_midi',
    yamahaModelId: 'psr_sx',
    protocolSummaryAr: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    protocolSummaryEn: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'yamaha_psr_a3000',
    category: 'yamaha',
    label: 'Yamaha PSR-A3000 / A2000',
    shortLabel: 'PSR-A3000/2000',
    brand: 'yamaha',
    keyboardMode: 'pa_series',
    korgProfileId: 'general_midi',
    yamahaModelId: 'psr_or700_a3000',
    protocolSummaryAr: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    protocolSummaryEn: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'yamaha_psr_or700',
    category: 'yamaha',
    label: 'Yamaha PSR-OR700',
    shortLabel: 'PSR-OR700',
    brand: 'yamaha',
    keyboardMode: 'pa_series',
    korgProfileId: 'general_midi',
    yamahaModelId: 'psr_or700_a3000',
    protocolSummaryAr: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    protocolSummaryEn: 'Yamaha Scale Tune (F0 43 10 4C 08 00 41) · XG Banks',
    defaultChannels: { ...FACTORY_CHANNELS },
  },

  // 3. Synthesizers
  {
    id: 'synth_kronos',
    category: 'synth',
    label: 'KORG Kronos / Nautilus',
    shortLabel: 'Kronos / Nautilus',
    brand: 'korg',
    keyboardMode: 'kronos',
    korgProfileId: 'kronos',
    protocolSummaryAr: 'MTS Real-Time SysEx + Pitch Bend · Prog/Combi Ch1',
    protocolSummaryEn: 'MTS Real-Time SysEx + Pitch Bend · Prog/Combi Ch1',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'synth_m3_triton',
    category: 'synth',
    label: 'KORG M3 / Triton',
    shortLabel: 'M3 / Triton',
    brand: 'korg',
    keyboardMode: 'kronos',
    korgProfileId: 'triton',
    protocolSummaryAr: 'MTS Real-Time SysEx + Pitch Bend · Prog/Combi Ch1',
    protocolSummaryEn: 'MTS Real-Time SysEx + Pitch Bend · Prog/Combi Ch1',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'synth_roland',
    category: 'synth',
    label: 'Roland Fantom / Juno',
    shortLabel: 'Roland Fantom/Juno',
    brand: 'korg',
    keyboardMode: 'kronos',
    korgProfileId: 'general_midi',
    protocolSummaryAr: 'MTS Real-Time SysEx + Pitch Bend · Bank+PC Ch1',
    protocolSummaryEn: 'MTS Real-Time SysEx + Pitch Bend · Bank+PC Ch1',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
  {
    id: 'synth_nord',
    category: 'synth',
    label: 'Nord Stage / Electro / Lead',
    shortLabel: 'Nord Series',
    brand: 'korg',
    keyboardMode: 'kronos',
    korgProfileId: 'general_midi',
    protocolSummaryAr: 'MTS Real-Time SysEx + Pitch Bend · Bank+PC Ch1',
    protocolSummaryEn: 'MTS Real-Time SysEx + Pitch Bend · Bank+PC Ch1',
    defaultChannels: { ...FACTORY_CHANNELS },
  },
];

export function getSmartModelSpec(id?: string | null): SmartKeyboardModel {
  return SMART_MODELS.find((m) => m.id === id) || SMART_MODELS[5]; // Default Pa600 / PA universal
}

export function loadSavedSmartModelId(): SmartModelId {
  try {
    const saved = localStorage.getItem(SMART_MODEL_STORAGE_KEY) as SmartModelId | null;
    if (saved && SMART_MODELS.some((m) => m.id === saved)) {
      return saved;
    }
  } catch (_) {}
  return 'korg_pa600';
}

/**
 * Builds the Korg Pa Universal Scale SysEx packet (F0 42 30 60 01 01 ... F7)
 * using 7-bit MSB-packed quarter-tone offsets across all 12 notes (C..B).
 */
function buildKorgPaUniversalScalePacket(tunings: Record<NoteName, NoteTuning>): number[] {
  const noteBytes12 = NOTE_NAMES.map((note) =>
    tunings[note]?.isQuarterTone ? 0xCE : 0x00
  );

  const block1Raw = [
    0x7D,
    0x00,
    noteBytes12[0],
    noteBytes12[1],
    noteBytes12[2],
    noteBytes12[3],
    noteBytes12[4],
  ];
  const block2Raw = [
    noteBytes12[5],
    noteBytes12[6],
    noteBytes12[7],
    noteBytes12[8],
    noteBytes12[9],
    noteBytes12[10],
    noteBytes12[11],
  ];

  let msb1 = 0;
  const group1: number[] = [];
  for (let i = 0; i < 7; i++) {
    if (block1Raw[i] & 0x80) msb1 |= 1 << (6 - i);
    group1.push(block1Raw[i] & 0x7F);
  }

  let msb2 = 0;
  const group2: number[] = [];
  for (let j = 0; j < 7; j++) {
    if (block2Raw[j] & 0x80) msb2 |= 1 << (6 - j);
    group2.push(block2Raw[j] & 0x7F);
  }

  return [
    0xF0, 0x42, 0x30, 0x60, 0x01, 0x01,
    msb1, ...group1,
    msb2, ...group2,
    0xF7,
  ];
}

/**
 * Builds the MMA MIDI Tuning Standard (MTS) Real-Time 1-Byte Scale/Octave Tuning SysEx:
 * F0 7F 7F 08 08 03 7F 7F [C..B bytes (0x40 = 0¢, 0x0E = -50¢)] F7
 */
function buildMtsScaleTuningPacket(tunings: Record<NoteName, NoteTuning>): number[] {
  const noteBytes = NOTE_NAMES.map((note) => {
    const t = tunings[note];
    const detune = t?.isQuarterTone ? (t.cents ?? -50) : (t?.cents ?? 0);
    return Math.max(0, Math.min(127, Math.round(64 + detune)));
  });

  return [
    0xF0, 0x7F, 0x7F, 0x08, 0x08, 0x03, 0x7F, 0x7F,
    ...noteBytes,
    0xF7,
  ];
}

/**
 * Automatically routes Scale Tuning to the active keyboard protocol:
 * - Korg PA: Korg Pa Universal Scale SysEx (F0 42 30 ...) + Pa3X SysEx
 * - Yamaha Oriental/Arranger: Yamaha Scale Tune SysEx (F0 43 10 4C 08 00 41 ...)
 * - Synthesizer: MIDI Tuning Standard (MTS Real-Time SysEx) + Pitch Bend microtuning
 */
export function sendSmartScaleTuning(
  tunings: Record<NoteName, NoteTuning>,
  smartModelId: SmartModelId
): { sent: boolean; sysexBlocked: boolean } {
  const spec = getSmartModelSpec(smartModelId);
  midiEngine.setInitialTunings(tunings);

  if (spec.category === 'yamaha') {
    return sendYamahaScaleTuning(tunings, spec.yamahaModelId || 'psr_a5000');
  }

  if (spec.category === 'synth') {
    const sysexBlocked = midiEngine.hasConnectedOutput() && !midiEngine.isSysExEnabled();
    if (!sysexBlocked) {
      const mtsPacket = buildMtsScaleTuningPacket(tunings);
      midiEngine.sendRaw(
        mtsPacket,
        `MTS Real-Time Scale Tuning (${spec.shortLabel})`,
        'sysex'
      );
    }
    return { sent: !sysexBlocked, sysexBlocked };
  }

  // Default: Korg PA Series (sends verified engine scale packet + Universal F0 42 30 packet)
  const res = midiEngine.sendQuarterToneScale(tunings);
  if (!res.sysexBlocked && midiEngine.getTuningProtocol() !== 'pitch_bend_only') {
    const universalPacket = buildKorgPaUniversalScalePacket(tunings);
    window.setTimeout(() => {
      midiEngine.sendRaw(
        universalPacket,
        `Korg PA Universal Scale SysEx (${spec.shortLabel})`,
        'sysex'
      );
    }, 6);
  }
  return res;
}

/**
 * Applies model-appropriate protocol, engine profile, and optional factory channel defaults.
 */
export function applySmartModelConfiguration(
  smartModelId: SmartModelId,
  options?: { resetChannelsToFactory?: boolean; autoRouteChannels?: boolean }
): SmartKeyboardModel {
  const spec = getSmartModelSpec(smartModelId);
  try {
    localStorage.setItem(SMART_MODEL_STORAGE_KEY, spec.id);
    if (spec.yamahaModelId) {
      localStorage.setItem('korg_yamaha_model_id_v1', spec.yamahaModelId);
    }
    localStorage.setItem('korg_active_brand', spec.brand);
    localStorage.setItem('korg_stage_keyboard_mode_v1', spec.keyboardMode);
  } catch (_) {}

  const korgProfile =
    KORG_MODELS.find((m) => m.id === spec.korgProfileId) ||
    KORG_MODELS.find((m) => m.id === 'pa600') ||
    KORG_MODELS[0];

  midiEngine.setModel(korgProfile, Boolean(options?.resetChannelsToFactory));

  if (spec.category === 'synth') {
    // Allow MTS SysEx + Pitch Bend microtuning readiness
    midiEngine.setTuningProtocol('pitch_bend_only');
  } else {
    midiEngine.setTuningProtocol('korg_pa3x_gs');
  }

  if (options?.resetChannelsToFactory || options?.autoRouteChannels) {
    midiEngine.setChannels(spec.defaultChannels);
  }

  if (options?.resetChannelsToFactory) {
    try {
      localStorage.setItem('korg_auto_bass_channel_v2', '5');
    } catch (_) {}
  }

  return spec;
}

export type UnifiedSoundRoutingMode = 'korg_perf' | 'korg_kb_set' | 'yamaha' | 'synth';

const KORG_KEYBOARD_SET_MODELS: ReadonlySet<SmartModelId> = new Set([
  'korg_pa4x',
  'korg_pa5x',
  'korg_pa700',
  'korg_pa1000',
]);

export interface UnifiedSoundRoutingInfo {
  mode: UnifiedSoundRoutingMode;
  modelId: SmartModelId;
  modelLabel: string;
  channel: 1 | 16;
}

/**
 * Resolves the background MIDI routing target for Stage sound buttons
 * based on the active Smart Keyboard Model (Plug & Play Auto-Routing).
 */
export function resolveUnifiedSoundRouting(
  smartModelId?: SmartModelId | string | null,
  activeBrand?: 'korg' | 'yamaha',
  keyboardMode?: KeyboardEngineMode
): UnifiedSoundRoutingInfo {
  const effectiveId = (smartModelId || loadSavedSmartModelId()) as SmartModelId;
  const spec = getSmartModelSpec(effectiveId);

  if (keyboardMode === 'kronos' || spec.category === 'synth' || effectiveId.startsWith('synth_')) {
    return {
      mode: 'synth',
      modelId: spec.id,
      modelLabel: spec.shortLabel,
      channel: 1,
    };
  }

  if (activeBrand === 'yamaha' || spec.category === 'yamaha' || effectiveId.startsWith('yamaha_')) {
    return {
      mode: 'yamaha',
      modelId: spec.id,
      modelLabel: spec.shortLabel,
      channel: 16,
    };
  }

  if (KORG_KEYBOARD_SET_MODELS.has(spec.id)) {
    return {
      mode: 'korg_kb_set',
      modelId: spec.id,
      modelLabel: spec.shortLabel,
      channel: 16,
    };
  }

  return {
    mode: 'korg_perf',
    modelId: spec.id,
    modelLabel: spec.shortLabel,
    channel: 16,
  };
}

export interface SmartModelSetupGuide {
  title: string;
  lines: [
    { title: string; detail: string },
    { title: string; detail: string },
    { title: string; detail: string },
  ];
}

/**
 * Generates a concise 3-line Plug & Play setup guide card tailored to the selected keyboard model.
 */
export function getSmartModelSetupGuide(
  smartModelId: SmartModelId,
  isAr: boolean
): SmartModelSetupGuide {
  const spec = getSmartModelSpec(smartModelId);

  if (spec.category === 'synth') {
    return {
      title: isAr
        ? `دليل الربط السريع — ${spec.label}`
        : `Quick Setup Guide — ${spec.label}`,
      lines: [
        {
          title: isAr ? '1. الضبط الوحيد المطلوب في الأورج:' : '1. Only Required Keyboard Setting:',
          detail: isAr
            ? 'GLOBAL > MIDI > MIDI Channel = Ch 1 (Global) مع تفعيل Bank/Prog Change و SysEx.'
            : 'Set GLOBAL > MIDI > MIDI Channel = Ch 1 (Global) and enable Bank/Program Change & SysEx.',
        },
        {
          title: isAr ? '2. التوصيل السريع (USB / BLE):' : '2. Fast Connection (USB / BLE):',
          detail: isAr
            ? 'صل كابل USB OTG بمنفذ USB DEVICE خلف الأورج واختر وضع USB: MIDI على الهاتف (أو اقترن بالبلوتوث).'
            : 'Plug USB-OTG into the rear USB DEVICE port with phone USB mode set to MIDI (or connect BLE MIDI).',
        },
        {
          title: isAr ? '3. العمل التلقائي (Plug & Play):' : '3. Automatic Routing:',
          detail: isAr
            ? 'تتبدل برامج Program / Combi فوراً على Ch 1 دون لمس Ch 16، مع تشريق MTS و Pitch-Bend تلقائياً.'
            : 'Switches Program / Combi directly on Ch 1 (no Ch 16 Control) with automatic MTS & Pitch-Bend tuning.',
        },
      ],
    };
  }

  if (spec.category === 'yamaha') {
    return {
      title: isAr
        ? `دليل الربط السريع — ${spec.label}`
        : `Quick Setup Guide — ${spec.label}`,
      lines: [
        {
          title: isAr ? '1. الضبط الوحيد المطلوب في الأورج:' : '1. Only Required Keyboard Setting:',
          detail: isAr
            ? 'FUNCTION > MIDI > Receive: اضبط Ch16 = Control / Reg (و Ch1 = Right 1 و Ch5 = Bass).'
            : 'FUNCTION > MIDI > Receive: set Ch16 = Control / Reg (and Ch1 = Right 1, Ch5 = Bass).',
        },
        {
          title: isAr ? '2. التوصيل السريع (USB / BLE):' : '2. Fast Connection (USB / BLE):',
          detail: isAr
            ? 'صل كابل USB OTG بمنفذ USB TO HOST خلف الياماها (وليس USB TO DEVICE) أو صل بلوتوث BLE.'
            : 'Plug USB-OTG into the rear USB TO HOST port (not USB TO DEVICE), or pair via BLE MIDI.',
        },
        {
          title: isAr ? '3. العمل التلقائي (Plug & Play):' : '3. Automatic Routing:',
          detail: isAr
            ? 'يستدعي أزرار Registration / Voice على Ch 16 دون تغيير الإيقاع، ويرسل تشريق ياماها (F0 43 10 4C) تلقائياً.'
            : 'Recalls Registration / Voice on Ch 16 without changing Styles, and sends Yamaha Scale Tune SysEx automatically.',
        },
      ],
    };
  }

  const isKbSet = KORG_KEYBOARD_SET_MODELS.has(spec.id);
  return {
    title: isAr
      ? `دليل الربط السريع — ${spec.label}`
      : `Quick Setup Guide — ${spec.label}`,
    lines: [
      {
        title: isAr ? '1. الضبط الوحيد المطلوب في الأورج:' : '1. Only Required Keyboard Setting:',
        detail: isAr
          ? 'GLOBAL > MIDI > MIDI IN CHANNELS > اضبط Ch16 = Control (و Ch1 = Upper 1 و Ch5 = Bass).'
          : 'GLOBAL > MIDI > MIDI IN CHANNELS > set Ch16 = Control (and Ch1 = Upper 1, Ch5 = Bass).',
      },
      {
        title: isAr ? '2. التوصيل السريع (USB / BLE):' : '2. Fast Connection (USB / BLE):',
        detail: isAr
          ? 'صل كابل USB OTG بمنفذ USB DEVICE المربع خلف الأورج وعلى الهاتف اختر USB: MIDI (أو بلوتوث BLE).'
          : 'Plug USB-OTG into the square USB DEVICE port behind the KORG and set phone USB mode to MIDI (or BLE).',
      },
      {
        title: isAr ? '3. العمل التلقائي (Plug & Play):' : '3. Automatic Routing:',
        detail: isAr
          ? isKbSet
            ? 'يرسل نفس بروتوكول Pa3X السريع إلى Keyboard Set Library على Ch 16 دون تغيير الإيقاع، مع تشريق الكورج تلقائياً.'
            : 'يرسل أزرار Performance والإيقاعات على Ch 16 بسرعة Pa3X المباشرة، مع تشريق الكورج العالمي تلقائياً.'
          : isKbSet
            ? 'Routes Stage sounds to Keyboard Set Library on Ch 16 (Pa3X burst, no Style change) + Korg Universal Scale.'
            : 'Routes Stage Performance & Style banks on Ch 16 with direct Pa3X speed + Korg Universal Scale SysEx.',
      },
    ],
  };
}
