import React, { useState, useEffect, useRef } from 'react';
import {
  CustomPadButton,
  NoteName,
  NoteTuning,
  MidiChannelSettings,
  OrganMultiPadConfig,
  PadIndividualColorId,
} from '../types';
import { NOTE_NAMES, NOTE_ARABIC_NAMES } from '../data/korgPresets';
import { midiEngine } from '../services/midiEngine';
import { audioEngine } from '../services/audioEngine';
import { isSoundIndexUnlocked, canUseProFeature } from '../services/licenseService';
import { PitchRibbon } from './PitchRibbon';
import {
  UiCustomizationSettings,
  DEFAULT_UI_SETTINGS,
  UI_THEME_PRESETS,
  getButtonSizeClasses,
  getButtonFontClasses,
} from '../data/uiThemes';
import { Edit3, Check, X, Play, Square, Music, Radio, Save, Sparkles, Smartphone, RotateCcw, Send, Usb, Lock, Maximize2, Minimize2, Palette, ArrowLeftRight } from 'lucide-react';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import {
  YamahaModelId,
  getYamahaModelSpec,
  sendYamahaScaleTuning,
  sendYamahaStyleControl,
  sendYamahaStyleSelect,
  sendYamahaStyleStartStop,
} from '../services/yamahaMidi';
import {
  loadSavedSmartModelId,
  resolveUnifiedSoundRouting,
  sendSmartScaleTuning,
  SmartModelId,
} from '../services/protocolRouter';
import { useScrollSafePress } from '../utils/useScrollSafePress';
import { rebuildSmartVoiceIndex } from '../services/smartVoiceIndex';

interface KorgStageViewProps {
  tunings: Record<NoteName, NoteTuning>;
  setTunings: React.Dispatch<React.SetStateAction<Record<NoteName, NoteTuning>>>;
  isPro: boolean;
  onRequirePro: (featureLabel?: string) => void;
  lang: 'ar' | 'en';
  uiSettings?: UiCustomizationSettings;
  keyboardMode?: KeyboardEngineMode;
  activeBrand?: 'korg' | 'yamaha';
  yamahaModel?: YamahaModelId;
  smartModelId?: SmartModelId;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  onOpenAiAssistant?: () => void;
  onOpenVoiceCopilot?: () => void;
}

const DEFAULT_LEFT_STYLES: CustomPadButton[] = [
  { id: 'sty_0', slotIndex: 0, page: 1, type: 'style', name: 'saidi 1', msb: 0, lsb: 1, pc: 11, color: 'purple' },
  { id: 'sty_1', slotIndex: 1, page: 1, type: 'style', name: 'wehda 1', msb: 0, lsb: 1, pc: 14, color: 'purple' },
  { id: 'sty_2', slotIndex: 2, page: 1, type: 'style', name: 'RUMBA', msb: 0, lsb: 3, pc: 31, color: 'orange' },
  { id: 'sty_3', slotIndex: 3, page: 1, type: 'style', name: 'BALADI', msb: 0, lsb: 1, pc: 15, color: 'red' },
  { id: 'sty_4', slotIndex: 4, page: 1, type: 'style', name: 'laff 1', msb: 0, lsb: 1, pc: 12, color: 'cyan' },
  { id: 'sty_5', slotIndex: 5, page: 1, type: 'style', name: 'DABKE', msb: 0, lsb: 2, pc: 20, color: 'blue' },
  { id: 'sty_6', slotIndex: 6, page: 1, type: 'style', name: 'laff 2', msb: 0, lsb: 1, pc: 13, color: 'emerald' },
  { id: 'sty_7', slotIndex: 7, page: 1, type: 'style', name: 'HAJAA', msb: 0, lsb: 2, pc: 22, color: 'blue' },
];

const DEFAULT_RIGHT_SOUNDS: CustomPadButton[] = [
  { id: 'snd_0', slotIndex: 0, page: 1, type: 'sound', name: 'STRING 1', msb: 1, lsb: 0, pc: 0, bankNumber: 0, performanceNumber: 1, color: 'purple', channel: 'ch16' },
  { id: 'snd_1', slotIndex: 1, page: 1, type: 'sound', name: 'STRING 2', msb: 1, lsb: 0, pc: 1, bankNumber: 0, performanceNumber: 2, color: 'purple', channel: 'ch16' },
  { id: 'snd_2', slotIndex: 2, page: 1, type: 'sound', name: 'STRING 3', msb: 1, lsb: 0, pc: 2, bankNumber: 0, performanceNumber: 3, color: 'red', channel: 'ch16' },
  { id: 'snd_3', slotIndex: 3, page: 1, type: 'sound', name: 'STRING 4', msb: 1, lsb: 0, pc: 3, bankNumber: 0, performanceNumber: 4, color: 'blue', channel: 'ch16' },
  { id: 'snd_4', slotIndex: 4, page: 1, type: 'sound', name: 'NAY 1', msb: 1, lsb: 0, pc: 4, bankNumber: 0, performanceNumber: 5, color: 'emerald', channel: 'ch16' },
  { id: 'snd_5', slotIndex: 5, page: 1, type: 'sound', name: 'TRITON LEAD', msb: 1, lsb: 0, pc: 5, bankNumber: 0, performanceNumber: 6, color: 'pink', channel: 'ch16' },
  { id: 'snd_6', slotIndex: 6, page: 1, type: 'sound', name: 'OUD 1', msb: 1, lsb: 0, pc: 6, bankNumber: 0, performanceNumber: 7, color: 'purple', channel: 'ch16' },
  { id: 'snd_7', slotIndex: 7, page: 1, type: 'sound', name: 'kamala', msb: 1, lsb: 0, pc: 7, bankNumber: 0, performanceNumber: 8, color: 'orange', channel: 'ch16' },
];

const TOTAL_STAGE_BANKS = 8;
const TOTAL_STYLE_BANKS = 8;
const PADS_PER_BANK = 8;
const SOUND_BANK_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8];
const STYLE_BANK_NUMBERS = [1, 2, 3, 4, 5, 6, 7, 8];
const BANK_COLORS_STORAGE_KEY = 'korg_stage_bank_colors_v1';
const STYLE_BANK_COLORS_STORAGE_KEY = 'korg_stage_style_bank_colors_v1';
const ORGAN_MULTIPADS_STORAGE_KEY = 'korg_stage_organ_multipads_v1';
const SOUND_ONLY_MODE_STORAGE_KEY = 'korg_stage_sound_only_mode_v1';
const TASHREEQ_SIDE_STORAGE_KEY = 'korg_stage_tashreeq_side_v1';

const DEFAULT_ORGAN_MULTIPADS: OrganMultiPadConfig[] = [
  { id: 1, name: 'PAD 1', mode: 'note', note: 36, pc: 0, channel: 16 },
  { id: 2, name: 'PAD 2', mode: 'note', note: 37, pc: 1, channel: 16 },
  { id: 3, name: 'PAD 3', mode: 'note', note: 38, pc: 2, channel: 16 },
  { id: 4, name: 'PAD 4', mode: 'note', note: 39, pc: 3, channel: 16 },
];

type BankColorId = PadIndividualColorId;

interface BankColorTheme {
  id: BankColorId;
  labelAr: string;
  labelEn: string;
  swatchClass: string;
  dotClass: string;
  tabActive: string;
  tabInactive: string;
  padIdle: string;
  padActive: string;
  padTextIdle: string;
  padTextActive: string;
}

const BANK_COLOR_PALETTE: Record<BankColorId, BankColorTheme> = {
  gold: {
    id: 'gold',
    labelAr: 'ذهبي فاتح',
    labelEn: 'Light Gold',
    swatchClass: 'bg-[#F5D061] shadow-[0_0_8px_rgba(245,208,97,0.45)]',
    dotClass: 'bg-[#F5D061]',
    tabActive: 'pad-fill-gold-active text-[#000000] ring-1 ring-[#F5D061]/80 shadow-[0_0_12px_rgba(245,208,97,0.55)]',
    tabInactive: 'bg-[#121622] text-[#F5D061] hover:bg-[#191E2D] shadow-[inset_0_1px_0_rgba(245,208,97,0.16)]',
    padIdle: 'pad-fill-gold shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.45)]',
    padActive: 'pad-fill-gold-active ring-1 ring-[#F5D061]/90 shadow-[0_0_18px_rgba(245,208,97,0.65)]',
    padTextIdle: 'text-[#000000] font-bold',
    padTextActive: 'text-[#000000] font-extrabold',
  },
  cyan: {
    id: 'cyan',
    labelAr: 'سماوي',
    labelEn: 'Cyan',
    swatchClass: 'bg-[#0EA5E9] shadow-[0_0_8px_rgba(56,189,248,0.45)]',
    dotClass: 'bg-[#38BDF8]',
    tabActive: 'pad-fill-cyan-active text-[#FFFFFF] shadow-[0_0_12px_rgba(56,189,248,0.72)]',
    tabInactive: 'bg-[#0E1726] text-[#38BDF8] hover:bg-sky-500/20 shadow-[inset_0_1px_0_rgba(56,189,248,0.16)]',
    padIdle: 'pad-fill-cyan shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(186,230,253,0.35)]',
    padActive: 'pad-fill-cyan-active ring-1 ring-[#38BDF8]/90 shadow-[0_0_18px_rgba(56,189,248,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  emerald: {
    id: 'emerald',
    labelAr: 'أخضر زمردي',
    labelEn: 'Emerald',
    swatchClass: 'bg-[#10B981] shadow-[0_0_8px_rgba(16,185,129,0.45)]',
    dotClass: 'bg-[#10B981]',
    tabActive: 'pad-fill-emerald-active text-[#FFFFFF] shadow-[0_0_12px_rgba(16,185,129,0.72)]',
    tabInactive: 'bg-[#0D1A18] text-[#34D399] hover:bg-emerald-500/20 shadow-[inset_0_1px_0_rgba(52,211,153,0.16)]',
    padIdle: 'pad-fill-emerald shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(167,243,208,0.35)]',
    padActive: 'pad-fill-emerald-active ring-1 ring-[#34D399]/90 shadow-[0_0_18px_rgba(16,185,129,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  crimson: {
    id: 'crimson',
    labelAr: 'أحمر',
    labelEn: 'Crimson',
    swatchClass: 'bg-[#DC2626] shadow-[0_0_8px_rgba(239,68,68,0.45)]',
    dotClass: 'bg-[#EF4444]',
    tabActive: 'pad-fill-crimson-active text-[#FFFFFF] shadow-[0_0_12px_rgba(239,68,68,0.72)]',
    tabInactive: 'bg-[#1C1016] text-[#FB7185] hover:bg-rose-500/20 shadow-[inset_0_1px_0_rgba(251,113,133,0.16)]',
    padIdle: 'pad-fill-crimson shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(254,202,202,0.35)]',
    padActive: 'pad-fill-crimson-active ring-1 ring-[#FB7185]/90 shadow-[0_0_18px_rgba(244,63,94,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  purple: {
    id: 'purple',
    labelAr: 'بنفسجي',
    labelEn: 'Purple',
    swatchClass: 'bg-[#9333EA] shadow-[0_0_8px_rgba(168,85,247,0.45)]',
    dotClass: 'bg-[#A855F7]',
    tabActive: 'pad-fill-purple-active text-[#FFFFFF] shadow-[0_0_12px_rgba(168,85,247,0.72)]',
    tabInactive: 'bg-[#171126] text-[#C084FC] hover:bg-purple-500/20 shadow-[inset_0_1px_0_rgba(192,132,252,0.16)]',
    padIdle: 'pad-fill-purple shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(233,213,255,0.35)]',
    padActive: 'pad-fill-purple-active ring-1 ring-[#C084FC]/90 shadow-[0_0_18px_rgba(168,85,247,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  amber: {
    id: 'amber',
    labelAr: 'أزرق ملكي',
    labelEn: 'Royal Blue',
    swatchClass: 'bg-[#2563EB] shadow-[0_0_8px_rgba(59,130,246,0.45)]',
    dotClass: 'bg-[#3B82F6]',
    tabActive: 'pad-fill-amber-active text-[#FFFFFF] shadow-[0_0_12px_rgba(59,130,246,0.72)]',
    tabInactive: 'bg-[#0F172A] text-[#60A5FA] hover:bg-blue-500/20 shadow-[inset_0_1px_0_rgba(96,165,250,0.16)]',
    padIdle: 'pad-fill-amber shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(191,219,254,0.35)]',
    padActive: 'pad-fill-amber-active ring-1 ring-[#60A5FA]/90 shadow-[0_0_18px_rgba(59,130,246,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
  silver: {
    id: 'silver',
    labelAr: 'فضي فاتح',
    labelEn: 'Silver',
    swatchClass: 'bg-[#E2E8F0] shadow-[0_0_8px_rgba(226,232,240,0.5)]',
    dotClass: 'bg-[#E2E8F0]',
    tabActive: 'pad-fill-silver-active text-[#000000] shadow-[0_0_12px_rgba(226,232,240,0.68)]',
    tabInactive: 'bg-[#161B26] text-slate-200 hover:bg-slate-400/20 shadow-[inset_0_1px_0_rgba(226,232,240,0.16)]',
    padIdle: 'pad-fill-silver shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.65)]',
    padActive: 'pad-fill-silver-active ring-1 ring-white/90 shadow-[0_0_18px_rgba(226,232,240,0.68)]',
    padTextIdle: 'text-[#000000] font-bold',
    padTextActive: 'text-[#000000] font-extrabold',
  },
  magenta: {
    id: 'magenta',
    labelAr: 'وردي',
    labelEn: 'Magenta',
    swatchClass: 'bg-[#DB2777] shadow-[0_0_8px_rgba(236,72,153,0.45)]',
    dotClass: 'bg-[#EC4899]',
    tabActive: 'pad-fill-magenta-active text-[#FFFFFF] shadow-[0_0_12px_rgba(236,72,153,0.72)]',
    tabInactive: 'bg-[#1F101E] text-[#F472B6] hover:bg-pink-500/20 shadow-[inset_0_1px_0_rgba(244,114,182,0.16)]',
    padIdle: 'pad-fill-magenta shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,207,232,0.35)]',
    padActive: 'pad-fill-magenta-active ring-1 ring-[#F472B6]/90 shadow-[0_0_18px_rgba(236,72,153,0.7)]',
    padTextIdle: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    padTextActive: 'text-[#FFFFFF] font-extrabold drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]',
  },
};

const BANK_COLOR_OPTIONS = Object.values(BANK_COLOR_PALETTE);

const getActiveMaqamLabel = (activeNotes: NoteName[], isAr: boolean): string => {
  if (activeNotes.length === 0) {
    return isAr ? 'التشريق · طبيعي' : 'Tashreeq · Natural';
  }
  const key = [...activeNotes].sort().join(',');
  const maqamMap: Record<string, { ar: string; en: string }> = {
    'B,E': { ar: 'بياتي / راست', en: 'Bayati / Rast' },
    'E': { ar: 'سيكاه / صبا', en: 'Sikah / Saba' },
    'A,E': { ar: 'بياتي لا', en: 'Bayati La' },
    'C#,F#': { ar: 'صبا / حجاز', en: 'Saba / Hijaz' },
    'A,D': { ar: 'نوى / كرد', en: 'Nawa / Kurd' },
    'B,F#': { ar: 'عراق', en: 'Iraq' },
    'B': { ar: 'سيكاه سي', en: 'Sikah B' },
  };
  const match = maqamMap[key];
  if (match) {
    return isAr ? `التشريق · ${match.ar}` : `Tashreeq · ${match.en}`;
  }
  const customList = isAr
    ? activeNotes.map((n) => NOTE_ARABIC_NAMES[n]?.ar || n).join('+')
    : activeNotes.join('+');
  return isAr ? `التشريق · ${customList}` : `Tashreeq · ${customList}`;
};

const STAGE_PAD_COLORS: CustomPadButton['color'][] = [
  'purple', 'blue', 'cyan', 'emerald', 'orange', 'red', 'pink', 'amber', 'green',
];

const buildExtraStyleBankDefaults = (): CustomPadButton[] => {
  const bankConfigs: Array<{ page: number; lsb: number; prefix: string; names?: string[] }> = [
    { page: 2, lsb: 27, prefix: 'U1', names: ['RAY RAY', 'STAIFI 1', 'MEZOUED', 'FEZZANI', 'ALLAOUY', 'REGGADA', 'MAQSOUM', 'CHAOUI 2'] },
    { page: 3, lsb: 26, prefix: 'U2', names: ['MAGHREB', 'SAMAI', 'GNAWA', 'CHAABI', 'ZENDALI', 'TARAB', 'WALTZ OR', 'SIRTO'] },
    { page: 4, lsb: 29, prefix: 'U3', names: ['BALADI 2', 'wehda k', 'raiii 1', 'chawii', 'KHALIJI', 'MALOUF', 'SLOW 6/8', 'DABKE U3'] },
    { page: 5, lsb: 15, prefix: 'FAV1' },
    { page: 6, lsb: 16, prefix: 'FAV2' },
    { page: 7, lsb: 17, prefix: 'FAV3' },
    { page: 8, lsb: 18, prefix: 'FAV4' },
  ];
  const out: CustomPadButton[] = [];
  bankConfigs.forEach((cfg) => {
    for (let i = 0; i < PADS_PER_BANK; i++) {
      out.push({
        id: `sty_b${cfg.page}_${i}`,
        slotIndex: i,
        page: cfg.page,
        type: 'style',
        name: cfg.names ? cfg.names[i] : `${cfg.prefix} STY ${i + 1}`,
        msb: 0,
        lsb: cfg.lsb,
        pc: i,
        color: STAGE_PAD_COLORS[(i + cfg.page) % STAGE_PAD_COLORS.length],
        messageType: 'bank_pc',
      });
    }
  });
  return out;
};

const buildExtraSoundBankDefaults = (): CustomPadButton[] => {
  const bankNames: Array<{ page: number; names: string[] }> = [
    {
      page: 2,
      names: [
        'KANUN 1', 'BOUZOUK', 'ZOURNA', 'ACCORD 1',
        'KAWALA 2', 'MEJWEZ', 'VIOLIN OR', 'OUD trml',
      ],
    },
    {
      page: 3,
      names: [
        'BRASS 1', 'BRASS 2', 'TRUMPET 1', 'SAX 1',
        'SAX 2', 'ETHNIC 1', 'ETHNIC 2', 'ETHNIC 3',
      ],
    },
    {
      page: 4,
      names: [
        'PIANO 1', 'PIANO 2', 'E.PIANO 1', 'E.PIANO 2',
        'ORGAN 1', 'SYN PAD 1', 'SYN LEAD 1', 'BELL 1',
      ],
    },
    {
      page: 5,
      names: [
        'STRING 5', 'STRING 7', 'OUD elec 2', 'GUITAR 1',
        'GUITAR 2', 'ACCORD F1', 'LEAD U2', 'STRINGS U2',
      ],
    },
    {
      page: 6,
      names: Array.from({ length: PADS_PER_BANK }, (_, i) => `PERF B5 · ${i + 1}`),
    },
    {
      page: 7,
      names: Array.from({ length: PADS_PER_BANK }, (_, i) => `PERF B6 · ${i + 1}`),
    },
    {
      page: 8,
      names: Array.from({ length: PADS_PER_BANK }, (_, i) => `PERF B7 · ${i + 1}`),
    },
  ];

  const out: CustomPadButton[] = [];
  bankNames.forEach((cfg) => {
    const bankNum = cfg.page - 1;
    cfg.names.forEach((name, i) => {
      out.push({
        id: `snd_b${cfg.page}_${i}`,
        slotIndex: i,
        page: cfg.page,
        type: 'sound',
        name,
        msb: 1,
        lsb: bankNum,
        pc: i,
        bankNumber: bankNum,
        performanceNumber: i + 1,
        color: STAGE_PAD_COLORS[(i + cfg.page) % STAGE_PAD_COLORS.length],
        channel: 'ch16',
      });
    });
  });
  return out;
};

const EXTRA_DEFAULT_STYLES: CustomPadButton[] = buildExtraStyleBankDefaults();
const EXTRA_DEFAULT_SOUNDS: CustomPadButton[] = buildExtraSoundBankDefaults();

const COLOR_CLASSES: Record<string, {
  bg: string;
  border: string;
  text: string;
  glow: string;
  accentBar: string;
  activeBg: string;
  activeBorder: string;
  activeGlow: string;
}> = {
  purple: {
    bg: 'pad-fill-purple',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(233,213,255,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-purple-500',
    activeBg: 'pad-fill-purple-active',
    activeBorder: 'ring-1 ring-[#C084FC]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(168,85,247,0.65)]',
  },
  blue: {
    bg: 'pad-fill-amber',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(191,219,254,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-blue-500',
    activeBg: 'pad-fill-amber-active',
    activeBorder: 'ring-1 ring-[#60A5FA]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(59,130,246,0.65)]',
  },
  cyan: {
    bg: 'pad-fill-cyan',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(186,230,253,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-cyan-400',
    activeBg: 'pad-fill-cyan-active',
    activeBorder: 'ring-1 ring-[#38BDF8]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(6,182,212,0.65)]',
  },
  emerald: {
    bg: 'pad-fill-emerald',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(167,243,208,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-emerald-400',
    activeBg: 'pad-fill-emerald-active',
    activeBorder: 'ring-1 ring-[#34D399]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(16,185,129,0.65)]',
  },
  green: {
    bg: 'pad-fill-emerald',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(167,243,208,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-green-400',
    activeBg: 'pad-fill-emerald-active',
    activeBorder: 'ring-1 ring-[#34D399]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(34,197,94,0.65)]',
  },
  red: {
    bg: 'pad-fill-crimson',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(254,202,202,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-rose-500',
    activeBg: 'pad-fill-crimson-active',
    activeBorder: 'ring-1 ring-[#FB7185]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(244,63,94,0.65)]',
  },
  orange: {
    bg: 'pad-fill-orange',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(254,215,170,0.35)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-orange-500',
    activeBg: 'pad-fill-orange-active',
    activeBorder: 'ring-1 ring-[#FB923C]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(249,115,22,0.65)]',
  },
  pink: {
    bg: 'pad-fill-magenta',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(251,207,232,0.3)]',
    text: 'text-[#FFFFFF] font-bold drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]',
    glow: 'shadow-black/40',
    accentBar: 'bg-pink-500',
    activeBg: 'pad-fill-magenta-active',
    activeBorder: 'ring-1 ring-[#F472B6]/85',
    activeGlow: 'shadow-[0_0_18px_rgba(236,72,153,0.65)]',
  },
  amber: {
    bg: 'pad-fill-gold',
    border: 'shadow-[0_4px_12px_rgba(0,0,0,0.6),inset_0_1px_0_rgba(255,255,255,0.45)]',
    text: 'text-[#000000] font-bold',
    glow: 'shadow-black/40',
    accentBar: 'bg-amber-400',
    activeBg: 'pad-fill-gold-active',
    activeBorder: 'ring-1 ring-[#FBBF24]/85',
    activeGlow: 'shadow-[0_0_16px_rgba(245,158,11,0.7)]',
  },
};

export const KorgStageView: React.FC<KorgStageViewProps> = ({
  tunings,
  setTunings,
  isPro,
  onRequirePro,
  lang,
  uiSettings = DEFAULT_UI_SETTINGS,
  keyboardMode = 'pa_series',
  activeBrand = 'korg',
  yamahaModel = 'psr_a5000',
  smartModelId,
  isFullscreen = false,
  onToggleFullscreen,
}) => {
  const isAr = lang === 'ar';
  const theme = UI_THEME_PRESETS[uiSettings.theme] || UI_THEME_PRESETS.gold;
  const soundTheme = UI_THEME_PRESETS[uiSettings.soundColor] || theme;
  const styleTheme = UI_THEME_PRESETS[uiSettings.styleColor] || theme;
  const landscapeBtnSize = getButtonSizeClasses(uiSettings.buttonSize, false);
  const portraitBtnSize = getButtonSizeClasses(uiSettings.buttonSize, true);
  const btnFonts = getButtonFontClasses(uiSettings.fontSize);

  const [bankColors, setBankColors] = useState<Record<number, BankColorId>>(() => {
    try {
      const raw = localStorage.getItem(BANK_COLORS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        const clean: Record<number, BankColorId> = {};
        for (const [k, v] of Object.entries(parsed)) {
          const bankIdx = Number(k);
          if (Number.isFinite(bankIdx) && bankIdx >= 1 && bankIdx <= TOTAL_STAGE_BANKS && v in BANK_COLOR_PALETTE) {
            clean[bankIdx] = v as BankColorId;
          }
        }
        return clean;
      }
    } catch {}
    return {};
  });
  const [isBankColorPickerOpen, setIsBankColorPickerOpen] = useState<boolean>(false);

  const [styleBankColors, setStyleBankColors] = useState<Record<number, BankColorId>>(() => {
    try {
      const raw = localStorage.getItem(STYLE_BANK_COLORS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, string>;
        const clean: Record<number, BankColorId> = {};
        for (const [k, v] of Object.entries(parsed)) {
          const bankIdx = Number(k);
          if (Number.isFinite(bankIdx) && bankIdx >= 1 && bankIdx <= TOTAL_STYLE_BANKS && v in BANK_COLOR_PALETTE) {
            clean[bankIdx] = v as BankColorId;
          }
        }
        return clean;
      }
    } catch {}
    return {};
  });
  const [isStyleBankColorPickerOpen, setIsStyleBankColorPickerOpen] = useState<boolean>(false);

  const setCustomBankColor = (bankPage: number, colorId: BankColorId | null) => {
    setBankColors((prev) => {
      const next = { ...prev };
      if (colorId === null) {
        delete next[bankPage];
      } else {
        next[bankPage] = colorId;
      }
      try {
        localStorage.setItem(BANK_COLORS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const setCustomStyleBankColor = (bankPage: number, colorId: BankColorId | null) => {
    setStyleBankColors((prev) => {
      const next = { ...prev };
      if (colorId === null) {
        delete next[bankPage];
      } else {
        next[bankPage] = colorId;
      }
      try {
        localStorage.setItem(STYLE_BANK_COLORS_STORAGE_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });
  };

  const getPadButtonClasses = (pad: CustomPadButton, isActive: boolean) => {
    if (pad.individualColor && BANK_COLOR_PALETTE[pad.individualColor]) {
      const pt = BANK_COLOR_PALETTE[pad.individualColor];
      return isActive ? `${pt.padActive} ${pt.padTextActive}` : `${pt.padIdle} ${pt.padTextIdle}`;
    }
    const bankColorMap = pad.type === 'style' ? styleBankColors : bankColors;
    const bankColorId = bankColorMap[pad.page ?? 1];
    if (bankColorId && BANK_COLOR_PALETTE[bankColorId]) {
      const bt = BANK_COLOR_PALETTE[bankColorId];
      return isActive ? `${bt.padActive} ${bt.padTextActive}` : `${bt.padIdle} ${bt.padTextIdle}`;
    }
    if (uiSettings.useIndividualPadColors) {
      const c = COLOR_CLASSES[pad.color] || COLOR_CLASSES.purple;
      return isActive
        ? `${c.activeBg} ${c.activeBorder} ${c.activeGlow} ${c.text}`
        : `${c.bg} ${c.border} ${c.text}`;
    }
    const sectionTheme = pad.type === 'sound' ? soundTheme : styleTheme;
    return isActive
      ? `${sectionTheme.buttonActive} ${sectionTheme.buttonTextActive}`
      : `${sectionTheme.buttonIdle} ${sectionTheme.buttonTextIdle}`;
  };

  const getPadTextColor = (pad: CustomPadButton, isActive: boolean) => {
    if (pad.individualColor && BANK_COLOR_PALETTE[pad.individualColor]) {
      const pt = BANK_COLOR_PALETTE[pad.individualColor];
      return isActive ? pt.padTextActive : pt.padTextIdle;
    }
    const bankColorMap = pad.type === 'style' ? styleBankColors : bankColors;
    const bankColorId = bankColorMap[pad.page ?? 1];
    if (bankColorId && BANK_COLOR_PALETTE[bankColorId]) {
      const bt = BANK_COLOR_PALETTE[bankColorId];
      return isActive ? bt.padTextActive : bt.padTextIdle;
    }
    if (uiSettings.useIndividualPadColors) {
      return (COLOR_CLASSES[pad.color] || COLOR_CLASSES.purple).text;
    }
    const sectionTheme = pad.type === 'sound' ? soundTheme : styleTheme;
    return isActive ? sectionTheme.buttonTextActive : sectionTheme.buttonTextIdle;
  };

  const [organMultiPads, setOrganMultiPads] = useState<OrganMultiPadConfig[]>(() => {
    try {
      const raw = localStorage.getItem(ORGAN_MULTIPADS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<OrganMultiPadConfig>[];
        if (Array.isArray(parsed) && parsed.length === 4) {
          return DEFAULT_ORGAN_MULTIPADS.map((def, idx) => {
            const p = parsed[idx] || {};
            const ch = Number(p.channel);
            const note = Number(p.note);
            const pc = Number(p.pc);
            return {
              id: def.id,
              name: typeof p.name === 'string' && p.name.trim() ? p.name.trim() : def.name,
              mode: p.mode === 'pc' ? 'pc' : 'note',
              note: Number.isFinite(note) ? Math.max(0, Math.min(127, Math.round(note))) : def.note,
              pc: Number.isFinite(pc) ? Math.max(0, Math.min(127, Math.round(pc))) : def.pc,
              channel: Number.isFinite(ch) ? Math.max(1, Math.min(16, Math.round(ch))) : def.channel,
            };
          });
        }
      }
    } catch {}
    return DEFAULT_ORGAN_MULTIPADS;
  });
  const [activeMultiPadIds, setActiveMultiPadIds] = useState<number[]>([]);
  const [editingMultiPad, setEditingMultiPad] = useState<OrganMultiPadConfig | null>(null);
  const activeMultiPadNotesRef = useRef<Array<{ id: number; channel: number; note: number }>>([]);

  const saveOrganMultiPads = (next: OrganMultiPadConfig[]) => {
    setOrganMultiPads(next);
    try {
      localStorage.setItem(ORGAN_MULTIPADS_STORAGE_KEY, JSON.stringify(next));
    } catch {}
  };

  // Active Sound Bank (B1..B8) & Style Bank (B1..B8)
  const [activeSoundBank, setActiveSoundBank] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('korg_stage_active_sound_bank'));
      if (Number.isFinite(n) && n >= 1 && n <= TOTAL_STAGE_BANKS) return Math.round(n);
    } catch {}
    return 1;
  });
  const [activeStyleBank, setActiveStyleBank] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('korg_stage_active_style_bank'));
      if (Number.isFinite(n) && n >= 1 && n <= TOTAL_STYLE_BANKS) return Math.round(n);
    } catch {}
    return 1;
  });

  // Sound / Performance Only Mode + Tashreeq Box Side (Left or Right)
  const [soundOnlyMode, setSoundOnlyMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem(SOUND_ONLY_MODE_STORAGE_KEY) === 'true';
    } catch {}
    return false;
  });
  const [tashreeqSide, setTashreeqSide] = useState<'left' | 'right'>(() => {
    try {
      const s = localStorage.getItem(TASHREEQ_SIDE_STORAGE_KEY);
      if (s === 'left' || s === 'right') return s;
    } catch {}
    return 'right';
  });

  // Scroll containers & bank jump refs
  const soundScrollRef = useRef<HTMLDivElement | null>(null);
  const styleScrollRef = useRef<HTMLDivElement | null>(null);
  const soundBankRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const styleBankRefs = useRef<Record<number, HTMLDivElement | null>>({});

  // Orientation and Layout Management
  const [layoutMode, setLayoutMode] = useState<'portrait' | 'landscape'>('portrait');

  // Vertical phone mode active tab: 'sounds' | 'styles' | 'all'
  const [portraitSection, setPortraitSection] = useState<'sounds' | 'styles' | 'all'>(() => {
    try {
      const s = localStorage.getItem('korg_stage_portrait_section');
      if (s === 'sounds' || s === 'styles' || s === 'all') return s;
    } catch {}
    return 'sounds';
  });

  const [activePreset, setActivePreset] = useState<'P1' | 'P2' | 'P3' | 'P4'>(() => {
    try {
      const s = localStorage.getItem('korg_stage_active_preset');
      if (s === 'P1' || s === 'P2' || s === 'P3' || s === 'P4') return s;
    } catch {}
    return 'P1';
  });
  const [isEditMode, setIsEditMode] = useState<boolean>(false);
  const [activeMemorySlot, setActiveMemorySlot] = useState<string>(() => {
    try {
      return localStorage.getItem('korg_stage_active_memory_slot') || 'P1';
    } catch {}
    return 'P1';
  });
  const [isCableConnected, setIsCableConnected] = useState<boolean>(
    () => midiEngine.hasConnectedOutput()
  );
  const [isSysExBlocked, setIsSysExBlocked] = useState<boolean>(
    () => midiEngine.hasConnectedOutput() && !midiEngine.isSysExEnabled()
  );
  const [channels, setChannels] = useState<MidiChannelSettings>(() => midiEngine.getChannels());
  const [performanceChannel, setPerformanceChannel] = useState<number>(() => {
    try {
      localStorage.setItem('korg_stage_perf_channel_v1', '16');
    } catch {}
    return 16;
  });

  // Memory Slots P0 - P7 persisted in localStorage
  const [memorySlots, setMemorySlots] = useState<Record<string, NoteName[]>>(() => {
    const defaults: Record<string, NoteName[]> = {
      P0: [],
      P1: ['E', 'B'],
      P2: ['E'],
      P3: ['E', 'A'],
      P4: ['C#', 'F#'],
      P5: ['D', 'A'],
      P6: ['B', 'F#'],
      P7: ['F#', 'B'],
    };
    try {
      const saved = localStorage.getItem('korg_tashreeq_slots');
      return saved ? { ...defaults, ...JSON.parse(saved) } : defaults;
    } catch {
      return defaults;
    }
  });

  // Active playing sound and style
  const [activeSoundId, setActiveSoundId] = useState<string>(() => {
    try {
      return localStorage.getItem('korg_stage_active_sound_id') || 'snd_0';
    } catch {}
    return 'snd_0';
  });
  const [activeStyleId, setActiveStyleId] = useState<string | null>(() => {
    try {
      return localStorage.getItem('korg_stage_active_style_id');
    } catch {}
    return null;
  });
  const [isPlayingRhythm, setIsPlayingRhythm] = useState<boolean>(false);
  const [activeVariation, setActiveVariation] = useState<1 | 2 | 3 | 4>(1);

  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_sound_bank', String(activeSoundBank)); } catch {}
  }, [activeSoundBank]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_style_bank', String(activeStyleBank)); } catch {}
  }, [activeStyleBank]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_portrait_section', portraitSection); } catch {}
  }, [portraitSection]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_preset', activePreset); } catch {}
  }, [activePreset]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_memory_slot', activeMemorySlot); } catch {}
  }, [activeMemorySlot]);
  useEffect(() => {
    try { localStorage.setItem('korg_stage_active_sound_id', activeSoundId); } catch {}
  }, [activeSoundId]);
  useEffect(() => {
    const handleAiPadSelect = (ev: Event) => {
      const detail = (ev as CustomEvent<{ padId?: string; page?: number }>).detail;
      if (detail?.padId) setActiveSoundId(detail.padId);
      if (typeof detail?.page === 'number' && detail.page >= 1 && detail.page <= TOTAL_STAGE_BANKS) {
        setActiveSoundBank(detail.page);
      }
    };
    window.addEventListener('korg-stage-select-pad', handleAiPadSelect);
    return () => window.removeEventListener('korg-stage-select-pad', handleAiPadSelect);
  }, []);
  useEffect(() => {
    try {
      if (activeStyleId) localStorage.setItem('korg_stage_active_style_id', activeStyleId);
      else localStorage.removeItem('korg_stage_active_style_id');
    } catch {}
  }, [activeStyleId]);
  useEffect(() => {
    try { localStorage.setItem(SOUND_ONLY_MODE_STORAGE_KEY, String(soundOnlyMode)); } catch {}
  }, [soundOnlyMode]);
  useEffect(() => {
    try { localStorage.setItem(TASHREEQ_SIDE_STORAGE_KEY, tashreeqSide); } catch {}
  }, [tashreeqSide]);
  useEffect(() => {
    try { localStorage.setItem('korg_tashreeq_slots', JSON.stringify(memorySlots)); } catch {}
  }, [memorySlots]);

  const reconcile64Pads = (
    existing: CustomPadButton[],
    allDefaults: CustomPadButton[],
    totalBanks: number
  ): CustomPadButton[] => {
    const out: CustomPadButton[] = [];
    for (let page = 1; page <= totalBanks; page++) {
      const existingInPage = existing.filter((p) => (p.page ?? 1) === page);
      for (let slotIndex = 0; slotIndex < PADS_PER_BANK; slotIndex++) {
        const def =
          allDefaults.find((d) => (d.page ?? 1) === page && d.slotIndex === slotIndex) ||
          allDefaults[(page - 1) * PADS_PER_BANK + slotIndex];
        const match =
          existing.find((p) => (p.page ?? 1) === page && p.slotIndex === slotIndex) ||
          (def ? existing.find((p) => p.id === def.id) : undefined) ||
          existingInPage[slotIndex];
        if (match) {
          out.push({
            ...match,
            page,
            slotIndex,
          });
        } else if (def) {
          out.push({
            ...def,
            page,
            slotIndex,
          });
        }
      }
    }
    return out;
  };

  // Pads Data (8 Banks x 8 Pads = 64 Styles & 64 Sounds)
  const [stylesPads, setStylesPads] = useState<CustomPadButton[]>(() => {
    const allDefaults = [...DEFAULT_LEFT_STYLES, ...EXTRA_DEFAULT_STYLES];
    try {
      const saved = localStorage.getItem('korg_arabscale_styles');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed.map((p: CustomPadButton, idx: number) => ({
            ...p,
            type: 'style' as const,
            page: typeof p.page === 'number' && p.page >= 1 ? p.page : 1,
            slotIndex: typeof p.slotIndex === 'number' ? p.slotIndex : idx % PADS_PER_BANK,
            messageType: p.messageType === 'pc_only' ? ('pc_only' as const) : ('bank_pc' as const),
            msb: Number.isFinite(Number(p.msb)) ? Math.max(0, Math.min(127, Math.round(Number(p.msb)))) : 0,
            lsb: Number.isFinite(Number(p.lsb)) ? Math.max(0, Math.min(127, Math.round(Number(p.lsb)))) : 0,
            pc: Number.isFinite(Number(p.pc)) ? Math.max(0, Math.min(127, Math.round(Number(p.pc)))) : 0,
            ...(p.individualColor && p.individualColor in BANK_COLOR_PALETTE
              ? { individualColor: p.individualColor }
              : {}),
          }));
          return reconcile64Pads(cleaned, allDefaults, TOTAL_STYLE_BANKS);
        }
      }
      return reconcile64Pads([], allDefaults, TOTAL_STYLE_BANKS);
    } catch {
      return reconcile64Pads([], allDefaults, TOTAL_STYLE_BANKS);
    }
  });

  const clampMidi = (v: unknown, fallback: number): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(127, Math.round(n)));
  };

  const clampBankNumber = (v: unknown, fallback: number = 0): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(15, Math.round(n)));
  };

  const clampPerfNumber = (v: unknown, fallback: number = 1): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(1, Math.min(32, Math.round(n)));
  };

  const clampOctave = (v: unknown): number => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(-2, Math.min(2, Math.round(n)));
  };

  const normalizeSoundPad = (p: CustomPadButton): CustomPadButton => {
    const fallbackBank = Math.max(0, Math.min(15, (Number(p.page) || 1) - 1));
    const bankNumber =
      typeof p.bankNumber === 'number' && Number.isFinite(p.bankNumber)
        ? clampBankNumber(p.bankNumber, fallbackBank)
        : (p.channel === 'ch16' || typeof p.channel === 'number') && (Number(p.msb) === 0 || Number(p.msb) === 1) && Number(p.lsb) >= 0 && Number(p.lsb) <= 15
        ? clampBankNumber(p.lsb, fallbackBank)
        : fallbackBank;

    const rawPc = Number.isFinite(Number(p.pc)) ? Math.max(0, Math.round(Number(p.pc))) : 0;
    const performanceNumber =
      typeof p.performanceNumber === 'number' && Number.isFinite(p.performanceNumber)
        ? clampPerfNumber(p.performanceNumber, 1)
        : clampPerfNumber((rawPc % 32) + 1, 1);

    const numericCh =
      typeof p.channel === 'number' && Number.isFinite(p.channel) && p.channel >= 1 && p.channel <= 16
        ? Math.round(p.channel)
        : undefined;

    return {
      id: p.id,
      slotIndex: p.slotIndex,
      page: p.page,
      type: 'sound',
      name: p.name,
      msb: 1,
      lsb: bankNumber,
      pc: performanceNumber - 1,
      bankNumber,
      performanceNumber,
      octave: clampOctave(p.octave),
      color: p.color,
      ...(p.individualColor && p.individualColor in BANK_COLOR_PALETTE
        ? { individualColor: p.individualColor }
        : {}),
      channel: 16,
      ...(p.isEmpty !== undefined ? { isEmpty: p.isEmpty } : {}),
    };
  };

  const normalizeStylePad = (p: CustomPadButton): CustomPadButton => ({
    ...p,
    type: 'style',
    messageType: p.messageType === 'pc_only' ? 'pc_only' : 'bank_pc',
    msb: clampMidi(p.msb, 0),
    lsb: clampMidi(p.lsb, 0),
    pc: clampMidi(p.pc, 0),
    individualColor:
      p.individualColor && p.individualColor in BANK_COLOR_PALETTE
        ? p.individualColor
        : undefined,
  });

  const [soundsPads, setSoundsPads] = useState<CustomPadButton[]>(() => {
    const allDefaults = [...DEFAULT_RIGHT_SOUNDS, ...EXTRA_DEFAULT_SOUNDS];
    try {
      const saved = localStorage.getItem('korg_arabscale_sounds');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const normalized = parsed.map((p: CustomPadButton, idx: number) =>
            normalizeSoundPad({
              ...p,
              page: typeof p.page === 'number' && p.page >= 1 ? p.page : 1,
              slotIndex: typeof p.slotIndex === 'number' ? p.slotIndex : idx % PADS_PER_BANK,
            })
          );
          return reconcile64Pads(normalized, allDefaults, TOTAL_STAGE_BANKS);
        }
      }
      return reconcile64Pads([], allDefaults, TOTAL_STAGE_BANKS);
    } catch {
      return reconcile64Pads([], allDefaults, TOTAL_STAGE_BANKS);
    }
  });

  // Always keep all 64 Sounds & 64 Styles synced in localStorage so Export Backup captures every bank
  useEffect(() => {
    try {
      localStorage.setItem('korg_arabscale_styles', JSON.stringify(stylesPads));
      rebuildSmartVoiceIndex();
    } catch {}
  }, [stylesPads]);
  useEffect(() => {
    try {
      localStorage.setItem('korg_arabscale_sounds', JSON.stringify(soundsPads));
      rebuildSmartVoiceIndex();
    } catch {}
  }, [soundsPads]);

  const jumpToSoundBank = (bankNum: number) => {
    setActiveSoundBank(bankNum);
    const container = soundScrollRef.current;
    const target = soundBankRefs.current[bankNum];
    if (container && target) {
      const offset = Math.max(0, target.offsetTop - container.offsetTop - 4);
      container.scrollTo({ top: offset, behavior: 'smooth' });
    }
  };

  const jumpToStyleBank = (bankNum: number) => {
    setActiveStyleBank(bankNum);
    const preferred = styleScrollRef.current;
    const container =
      preferred && preferred.scrollHeight > preferred.clientHeight + 2
        ? preferred
        : soundScrollRef.current;
    const target = styleBankRefs.current[bankNum];
    if (container && target) {
      const offset = Math.max(0, target.offsetTop - container.offsetTop - 4);
      container.scrollTo({ top: offset, behavior: 'smooth' });
    }
  };

  // Editor Modal
  const [editingPad, setEditingPad] = useState<CustomPadButton | null>(null);
  const { getPressProps } = useScrollSafePress();
  const [toast, setToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 2500);
  };

  const openPadEditorModal = (pad: CustomPadButton) => {
    setEditingPad(pad.type === 'sound' ? normalizeSoundPad(pad) : normalizeStylePad(pad));
  };

  const triggerPadLongPressEdit = (pad: CustomPadButton) => {
    if (!canUseProFeature('edit_sound', isPro)) {
      onRequirePro(isAr ? 'تعديل الأزرار والأصوات' : 'Edit Sound Buttons');
      return;
    }
    openPadEditorModal(pad);
  };

  useEffect(() => {
    const unsub = midiEngine.subscribeState(() => {
      const connected = midiEngine.hasConnectedOutput();
      setIsCableConnected(connected);
      setIsSysExBlocked(connected && !midiEngine.isSysExEnabled());
      setChannels(midiEngine.getChannels());
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!isPro) {
      setIsEditMode(false);
      setEditingPad(null);
    }
  }, [isPro]);

  // Detect physical phone rotation (orientation change)
  useEffect(() => {
    const handleOrientation = () => {
      // Automatically switch layout when the phone is flipped/rotated
      if (window.innerWidth > window.innerHeight) {
        setLayoutMode('landscape');
      } else {
        setLayoutMode('portrait');
      }
    };

    window.addEventListener('resize', handleOrientation);
    window.addEventListener('orientationchange', handleOrientation);
    
    // Also listen to screen.orientation API if available
    if (window.screen && window.screen.orientation) {
      window.screen.orientation.addEventListener('change', handleOrientation);
    }

    return () => {
      window.removeEventListener('resize', handleOrientation);
      window.removeEventListener('orientationchange', handleOrientation);
      if (window.screen && window.screen.orientation) {
        window.screen.orientation.removeEventListener('change', handleOrientation);
      }
    };
  }, []);

  // Active orientation state
  const effectiveIsLandscape = layoutMode === 'landscape';

  const saveStyles = (pads: CustomPadButton[]) => {
    const normalized = pads.map(p => normalizeStylePad(p));
    setStylesPads(normalized);
    try { localStorage.setItem('korg_arabscale_styles', JSON.stringify(normalized)); } catch (_) {}
  };

  const saveSounds = (pads: CustomPadButton[]) => {
    const normalized = pads.map(p => normalizeSoundPad(p));
    setSoundsPads(normalized);
    try { localStorage.setItem('korg_arabscale_sounds', JSON.stringify(normalized)); } catch (_) {}
  };

  const sendSoundPadToKorg = (pad: CustomPadButton) => {
    const norm = normalizeSoundPad(pad);
    const bankNumber = norm.bankNumber ?? 0;
    const performanceNumber = norm.performanceNumber ?? 1;
    const octaveShift = clampOctave(norm.octave);
    const octLabel = octaveShift !== 0 ? ` · OCT ${octaveShift > 0 ? `+${octaveShift}` : octaveShift}` : '';
    const effectiveSmartId = (smartModelId || loadSavedSmartModelId()) as SmartModelId;
    const routing = resolveUnifiedSoundRouting(effectiveSmartId, activeBrand, keyboardMode);

    midiEngine.sendUnifiedSoundBurst({
      mode: routing.mode,
      modelLabel: routing.modelLabel,
      bankNumber,
      performanceNumber,
      soundId: pad.id,
      soundName: norm.name,
      octaveShift,
    });

    if (routing.mode === 'synth') {
      showToast(
        isAr
          ? `${routing.modelLabel} Ch 1 · بنك ${bankNumber} · رقم ${performanceNumber - 1}: ${norm.name}${octLabel}`
          : `${routing.modelLabel} Ch 1 · Bank ${bankNumber} · PC ${performanceNumber - 1}: ${norm.name}${octLabel}`
      );
      return;
    }

    if (routing.mode === 'yamaha') {
      showToast(
        isAr
          ? `${routing.modelLabel} Ch 16 · بنك ${bankNumber} · رقم ${performanceNumber}: ${norm.name}${octLabel}`
          : `${routing.modelLabel} Ch 16 Reg · Bank ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
      );
      return;
    }

    if (routing.mode === 'korg_kb_set') {
      showToast(
        isAr
          ? `${routing.modelLabel} Ch 16 · Keyboard Set ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
          : `${routing.modelLabel} Ch 16 KB Set · Bank ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
      );
      return;
    }

    showToast(
      isAr
        ? `PERFORMANCE Ch 16 · بنك ${bankNumber} · رقم ${performanceNumber}: ${norm.name}${octLabel}`
        : `Ch 16 Control Perf · Bank ${bankNumber} · #${performanceNumber}: ${norm.name}${octLabel}`
    );
  };

  const sendStylePadToKorg = (pad: CustomPadButton, autoStart: boolean = true) => {
    const normalizedStyle = normalizeStylePad(pad);
    const isSingleNumber = normalizedStyle.messageType === 'pc_only';
    if (autoStart) {
      setIsPlayingRhythm(true);
    }
    if (activeBrand === 'yamaha') {
      sendYamahaStyleSelect(
        normalizedStyle.msb,
        normalizedStyle.lsb,
        normalizedStyle.pc,
        normalizedStyle.name,
        yamahaModel
      );
      if (autoStart) {
        sendYamahaStyleStartStop('start', yamahaModel);
      }
      const spec = getYamahaModelSpec(yamahaModel);
      showToast(
        isAr
          ? `إيقاع ${spec.shortLabel}: ${normalizedStyle.name}`
          : `${spec.shortLabel} Style: ${normalizedStyle.name}`
      );
      return;
    }
    midiEngine.sendStyleSelect(normalizedStyle.msb, normalizedStyle.lsb, normalizedStyle.pc, normalizedStyle.name, {
      singleNumberOnly: isSingleNumber,
      forceCh16: true,
      autoStart,
    });
    showToast(
      isSingleNumber
        ? (isAr ? `إيقاع مباشر (PC ${normalizedStyle.pc}): ${normalizedStyle.name}` : `Direct Style (PC ${normalizedStyle.pc}): ${normalizedStyle.name}`)
        : (isAr ? `تغيير الإيقاع: ${normalizedStyle.name}` : `Style: ${normalizedStyle.name}`)
    );
  };

  const aiStageSyncRef = useRef({
    stylesPads,
    sendStylePadToKorg,
    jumpToSoundBank,
    jumpToStyleBank,
  });
  aiStageSyncRef.current = {
    stylesPads,
    sendStylePadToKorg,
    jumpToSoundBank,
    jumpToStyleBank,
  };

  useEffect(() => {
    const onSelectStylePad = (ev: Event) => {
      const detail = (ev as CustomEvent<{ padId?: string; page?: number; autoStart?: boolean }>).detail;
      if (!detail?.padId) return;
      const targetPad = aiStageSyncRef.current.stylesPads.find((p) => p.id === detail.padId);
      if (!targetPad) return;
      const page = typeof detail.page === 'number' ? detail.page : targetPad.page ?? 1;
      setActiveStyleId(targetPad.id);
      aiStageSyncRef.current.jumpToStyleBank(page);
      aiStageSyncRef.current.sendStylePadToKorg(targetPad, detail.autoStart !== false);
    };

    const onSelectBank = (ev: Event) => {
      const detail = (ev as CustomEvent<{ target?: 'sounds' | 'styles'; bank?: number }>).detail;
      if (typeof detail?.bank !== 'number') return;
      if (detail.target === 'styles') {
        aiStageSyncRef.current.jumpToStyleBank(detail.bank);
      } else {
        aiStageSyncRef.current.jumpToSoundBank(detail.bank);
      }
    };

    const onRhythmState = (ev: Event) => {
      const detail = (ev as CustomEvent<{ isPlaying?: boolean; variation?: 1 | 2 | 3 | 4 }>).detail;
      if (typeof detail?.isPlaying === 'boolean') {
        setIsPlayingRhythm(detail.isPlaying);
      }
      if (detail?.variation && detail.variation >= 1 && detail.variation <= 4) {
        setActiveVariation(detail.variation);
      }
    };

    window.addEventListener('korg-stage-select-style-pad', onSelectStylePad as EventListener);
    window.addEventListener('korg-stage-select-bank', onSelectBank as EventListener);
    window.addEventListener('korg-stage-rhythm-state', onRhythmState as EventListener);
    return () => {
      window.removeEventListener('korg-stage-select-style-pad', onSelectStylePad as EventListener);
      window.removeEventListener('korg-stage-select-bank', onSelectBank as EventListener);
      window.removeEventListener('korg-stage-rhythm-state', onRhythmState as EventListener);
    };
  }, []);

  const handlePadClick = (pad: CustomPadButton) => {
    if (isEditMode) {
      if (!canUseProFeature('edit_sound', isPro)) {
        onRequirePro(isAr ? 'تعديل الأزرار والأصوات (MSB / LSB / PC)' : 'Edit Sound Buttons');
        return;
      }
      openPadEditorModal(pad);
      return;
    }

    if (pad.type === 'sound') {
      const padPage = pad.page ?? 1;
      const pagePads = soundsPads.filter((p) => (p.page ?? 1) === padPage);
      const idxInPage = pagePads.findIndex((p) => p.id === pad.id);
      const tierIdx = padPage === 1 ? idxInPage : 99 + Math.max(0, idxInPage);
      if (!isSoundIndexUnlocked(tierIdx, isPro)) {
        onRequirePro(pad.name);
        return;
      }
    }

    if (pad.type === 'sound') {
      const lower = pad.name.toLowerCase();
      if (lower.includes('oud')) audioEngine.setInstrument('oud');
      else if (lower.includes('nay')) audioEngine.setInstrument('nay');
      else if (lower.includes('triton') || lower.includes('lead')) audioEngine.setInstrument('lead');
      else if (lower.includes('kamala') || lower.includes('accord')) audioEngine.setInstrument('accordion');
      else audioEngine.setInstrument('strings');

      setActiveSoundBank(pad.page ?? 1);
      setActiveSoundId(pad.id);
      sendSoundPadToKorg(pad);
    } else {
      setActiveStyleBank(pad.page ?? 1);
      setActiveStyleId(pad.id);
      sendStylePadToKorg(pad, true);
    }
  };

  const handleSaveEdit = (updated: CustomPadButton) => {
    if (!canUseProFeature('edit_sound', isPro)) {
      onRequirePro(isAr ? 'تعديل الأزرار والأصوات (MSB / LSB / PC)' : 'Edit Sound Buttons');
      setEditingPad(null);
      return;
    }
    if (updated.type === 'sound') {
      const normalizedSound: CustomPadButton = {
        ...normalizeSoundPad(updated),
        isEmpty: false,
      };
      const res = soundsPads.map(p => p.id === updated.id ? normalizedSound : p);
      saveSounds(res);
    } else {
      const normalizedStyle: CustomPadButton = {
        ...normalizeStylePad(updated),
        isEmpty: false,
      };
      const res = stylesPads.map(p => p.id === updated.id ? normalizedStyle : p);
      saveStyles(res);
    }
    setEditingPad(null);
    showToast(isAr ? 'تم حفظ التعديل' : 'Saved');
  };

  const buildTuningsFromNotes = (quarterNotes: NoteName[]): Record<NoteName, NoteTuning> => {
    const updated: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach(n => {
      const isTuned = quarterNotes.includes(n);
      updated[n] = {
        note: n,
        nameAr: NOTE_ARABIC_NAMES[n].ar,
        nameEn: n,
        isQuarterTone: isTuned,
        cents: isTuned ? -50 : 0,
      };
    });
    return updated;
  };

  const sendScaleAndToast = (updated: Record<NoteName, NoteTuning>, normalMsg: string) => {
    const res = sendSmartScaleTuning(updated, smartModelId || loadSavedSmartModelId());
    if (res.sysexBlocked) {
      showToast(
        isAr
          ? 'تحذير: المتصفح يمنع SysEx! افتح الرابط في المتصفح مباشرة واضغط السماح بـ SysEx.'
          : 'SysEx blocked by browser! Open directly in your browser and allow MIDI SysEx.'
      );
    } else {
      showToast(normalMsg);
    }
  };

  const toggleQuarterNote = (note: NoteName) => {
    if (!canUseProFeature('manual_tashreeq', isPro)) {
      onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Keys');
      return;
    }
    const current = tunings[note];
    const isQuarter = !current.isQuarterTone;
    const updated: Record<NoteName, NoteTuning> = {
      ...tunings,
      [note]: {
        ...current,
        isQuarterTone: isQuarter,
        cents: isQuarter ? -50 : 0,
      },
    };
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(
      updated,
      isQuarter
        ? (isAr ? `تم تشريق ${NOTE_ARABIC_NAMES[note].ar} (-50¢)` : `Tuned ${note} (-50¢)`)
        : (isAr ? `إلغاء تشريق ${NOTE_ARABIC_NAMES[note].ar} (0¢)` : `Reset ${note} (0¢)`)
    );
  };

  const applyCombo = (notes: NoteName[], label: string) => {
    const updated = buildTuningsFromNotes(notes);
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(updated, isAr ? `تفعيل ${label}` : `Applied ${label}`);
  };

  const resetTashreeq = () => {
    const updated = buildTuningsFromNotes([]);
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(updated, isAr ? 'تم تصفير التشريق (سلم طبيعي)' : 'Scale Reset (Equal Temp)');
  };

  const recallMemorySlot = (slot: string) => {
    if (!canUseProFeature('preset_slots', isPro)) {
      onRequirePro(isAr ? `أزرار البريسيت (${slot})` : `Preset Slot (${slot})`);
      return;
    }
    setActiveMemorySlot(slot);
    const notes = memorySlots[slot] || [];
    const updated = buildTuningsFromNotes(notes);
    setTunings(updated);
    audioEngine.setTunings(updated);
    sendScaleAndToast(
      updated,
      notes.length > 0
        ? (isAr ? `استدعاء ${slot}: ${notes.join(' + ')}` : `Recalled ${slot}: ${notes.join('+')}`)
        : (isAr ? `استدعاء ${slot}: سلم طبيعي` : `Recalled ${slot}: Natural`)
    );
  };

  const saveMemorySlot = () => {
    if (!isPro) {
      onRequirePro(isAr ? 'حفظ البريسيت P0-P7' : 'Save Preset P0-P7');
      return;
    }
    const activeNotes = NOTE_NAMES.filter(n => tunings[n]?.isQuarterTone);
    const nextSlots = { ...memorySlots, [activeMemorySlot]: activeNotes };
    setMemorySlots(nextSlots);
    try {
      localStorage.setItem('korg_tashreeq_slots', JSON.stringify(nextSlots));
    } catch (_) {}
    showToast(isAr ? `تم حفظ التشريق في ${activeMemorySlot}` : `Saved to ${activeMemorySlot}`);
  };

  const handleTriggerOrganMultiPad = (pad: OrganMultiPadConfig, ignoreEditMode: boolean = false) => {
    if (isEditMode && !ignoreEditMode) {
      setEditingMultiPad({ ...pad });
      return;
    }
    const safeCh = Math.max(1, Math.min(16, Math.round(pad.channel || 16)));
    const chIdx = safeCh - 1;
    if (pad.mode === 'pc') {
      const safePc = clampMidi(pad.pc, 0);
      midiEngine.sendRaw(
        [0xC0 | chIdx, safePc],
        `Multi-Pad ${pad.name} · PC ${safePc} [Ch ${safeCh}]`,
        'pc',
        safeCh
      );
      showToast(`${pad.name} · PC ${safePc} · Ch ${safeCh}`);
    } else {
      const safeNote = clampMidi(pad.note, 36);
      midiEngine.sendNoteOn(safeCh, safeNote, 118);
      activeMultiPadNotesRef.current = [
        ...activeMultiPadNotesRef.current.filter((item) => item.id !== pad.id),
        { id: pad.id, channel: safeCh, note: safeNote },
      ];
      if (!midiEngine.hasConnectedOutput()) {
        audioEngine.playPadSound(pad.id);
      }
      showToast(`${pad.name} · Note ${safeNote} · Ch ${safeCh}`);
    }
    setActiveMultiPadIds((prev) => (prev.includes(pad.id) ? prev : [...prev, pad.id]));
  };

  const handleStopOrganMultiPads = () => {
    const heldNotes = activeMultiPadNotesRef.current;
    const channelsToClear = new Set<number>();
    heldNotes.forEach((entry) => {
      midiEngine.sendNoteOff(entry.channel, entry.note);
      channelsToClear.add(entry.channel);
    });
    organMultiPads.forEach((p) => {
      if (p.mode === 'note') {
        channelsToClear.add(Math.max(1, Math.min(16, Math.round(p.channel || 16))));
      }
    });
    channelsToClear.forEach((ch) => {
      const chIdx = Math.max(0, Math.min(15, ch - 1));
      midiEngine.sendRaw([0xB0 | chIdx, 123, 0], `Multi-Pad Stop (All Notes Off Ch ${ch})`, 'cc', ch);
    });
    if (activeBrand === 'korg') {
      const arrCh = Math.max(1, Math.min(16, channels.arranger || 16));
      midiEngine.sendRaw([0xB0 | (arrCh - 1), 84, 0], `KORG Pad Stop [Ch ${arrCh}]`, 'cc', arrCh);
    }
    activeMultiPadNotesRef.current = [];
    setActiveMultiPadIds([]);
    showToast(isAr ? 'تم إيقاف البادات (STOP)' : 'Multi-Pads Stopped');
  };

  const activeTunedNotes = NOTE_NAMES.filter(n => tunings[n]?.isQuarterTone);

  const tunerKeys: { note: NoteName; label: string; isBlack: boolean }[] = [
    { note: 'C', label: 'DO', isBlack: false },
    { note: 'C#', label: 'DO#', isBlack: true },
    { note: 'D', label: 'RE', isBlack: false },
    { note: 'D#', label: 'RE#', isBlack: true },
    { note: 'E', label: 'MI', isBlack: false },
    { note: 'F', label: 'FA', isBlack: false },
    { note: 'F#', label: 'FA#', isBlack: true },
    { note: 'G', label: 'SOL', isBlack: false },
    { note: 'G#', label: 'SOL#', isBlack: true },
    { note: 'A', label: 'LA', isBlack: false },
    { note: 'A#', label: 'LA#', isBlack: true },
    { note: 'B', label: 'SI', isBlack: false },
  ];

  // Reusable 12-Key 8K+ OLED Scale Box (Blue Crystal Naturals + Obsidian-Black Sharps, Active Ice Cyan -50¢)
  const renderBlueBlackScaleKeys = (heightClass: string, blackHeightClass: string) => (
    <div
      dir="ltr"
      data-no-taptic="true"
      className={`relative ${heightClass} w-full select-none touch-pan-y bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md shadow-[inset_0_2px_10px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] rounded-[14px] p-1.5 overflow-hidden`}
    >
      {!isPro && (
        <button
          type="button"
          {...getPressProps('scale_pro_lock', () =>
            onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Keys')
          )}
          className="absolute top-1.5 end-1.5 z-20 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#050507] shadow-[0_0_10px_rgba(56,189,248,0.35)] text-[#BAE6FD] text-[9px] font-black touch-pan-y"
        >
          <Lock className="w-2.5 h-2.5" />
          <span>PRO</span>
        </button>
      )}

      {/* 7 Natural Keys (Crystal Piano Blue -> Active Ice Cyan -50¢) */}
      <div className="flex h-full w-full gap-1">
        {tunerKeys.filter(k => !k.isBlack).map(k => {
          const isTuned = tunings[k.note]?.isQuarterTone;
          const ptrKey = `scale_${k.note}`;
          return (
            <button
              key={k.note}
              {...getPressProps(ptrKey, () => toggleQuarterNote(k.note))}
              className={`relative flex-1 h-full rounded-b-lg rounded-t-sm flex flex-col justify-end pb-1.5 items-center active-press touch-pan-y ${
                !isPro
                  ? 'crystal-piano-blue opacity-70 text-blue-100/80'
                  : isTuned
                  ? 'crystal-piano-gold ring-1 ring-[#38BDF8] text-[#070B14]'
                  : 'crystal-piano-blue text-white'
              }`}
            >
              {isTuned && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_6px_#10B981] mb-auto mt-1" />
              )}
              {!isPro ? (
                <Lock className="w-2.5 h-2.5 text-[#BAE6FD] mb-0.5" />
              ) : isTuned ? (
                <span className="text-[9px] font-mono font-black bg-[#050507] text-[#BAE6FD] px-1 rounded mb-0.5">
                  -50
                </span>
              ) : null}
              <span className={`font-black text-[10px] sm:text-xs font-mono block leading-none ${isTuned && isPro ? 'text-[#070B14]' : 'text-white'}`}>
                {k.label}
              </span>
            </button>
          );
        })}
      </div>

      {/* 5 Sharp / Flat Keys overlapping at top (Obsidian Crystal -> Active Ice Cyan -50¢) */}
      <div className={`absolute inset-x-1.5 top-1.5 ${blackHeightClass} pointer-events-none`}>
        {[
          { note: 'C#' as NoteName, label: 'DO#', boundary: 1 },
          { note: 'D#' as NoteName, label: 'RE#', boundary: 2 },
          { note: 'F#' as NoteName, label: 'FA#', boundary: 4 },
          { note: 'G#' as NoteName, label: 'SOL#', boundary: 5 },
          { note: 'A#' as NoteName, label: 'LA#', boundary: 6 },
        ].map(bk => {
          const isTuned = tunings[bk.note]?.isQuarterTone;
          const ptrKey = `scale_${bk.note}`;
          return (
            <button
              key={bk.note}
              {...getPressProps(ptrKey, () => toggleQuarterNote(bk.note))}
              style={{ left: `${(bk.boundary / 7) * 100}%`, width: '10.5%' }}
              className={`pointer-events-auto absolute top-0 -translate-x-1/2 h-full rounded-b-md flex flex-col justify-end pb-1 items-center z-10 active-press touch-pan-y ${
                !isPro
                  ? 'crystal-piano-obsidian text-slate-400'
                  : isTuned
                  ? 'crystal-piano-gold text-[#070B14] ring-1 ring-[#38BDF8]'
                  : 'crystal-piano-obsidian hover:brightness-125 text-slate-100'
              }`}
            >
              {!isPro ? (
                <Lock className="w-2 h-2 text-[#BAE6FD] mb-0.5" />
              ) : isTuned ? (
                <span className="text-[8px] font-mono font-black bg-[#050507] text-[#BAE6FD] px-0.5 rounded mb-0.5">
                  -50
                </span>
              ) : null}
              <span className={`text-[8px] sm:text-[9px] font-mono font-black leading-none ${isTuned && isPro ? 'text-[#070B14]' : 'text-slate-100'}`}>
                {bk.label}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );

  const render64SoundsScrollGrid = (mode: 'landscape' | 'portrait' | 'sound-only') => {
    const heightClass =
      mode === 'sound-only'
        ? 'h-[320px] sm:h-[370px] md:h-[420px] lg:h-[450px]'
        : mode === 'portrait'
        ? 'h-[290px] sm:h-[340px] md:h-[380px]'
        : 'h-[280px] sm:h-[315px] md:h-[350px] lg:h-[380px]';
    const gridCols =
      mode === 'sound-only'
        ? 'grid-cols-2 sm:grid-cols-4'
        : mode === 'portrait'
        ? 'grid-cols-2 sm:grid-cols-4'
        : 'grid-cols-2 md:grid-cols-4';
    const padSizeClass = mode === 'portrait' ? portraitBtnSize : landscapeBtnSize;
    const keyPrefix = mode === 'sound-only' ? 'so_snd' : mode === 'portrait' ? 'p_snd' : 'l_snd';

    return (
      <div
        ref={soundScrollRef}
        className={`overflow-y-auto touch-pan-y stage-smooth-surface ${heightClass} pr-0.5 space-y-2`}
      >
        {SOUND_BANK_NUMBERS.map((bankNum) => {
          const bankPads = soundsPads.filter((p) => (p.page ?? 1) === bankNum);
          const customColor = bankColors[bankNum] ? BANK_COLOR_PALETTE[bankColors[bankNum]] : null;
          const isSelectedBank = activeSoundBank === bankNum;
          return (
            <div
              key={`snd_sec_${mode}_${bankNum}`}
              ref={(el) => {
                soundBankRefs.current[bankNum] = el;
              }}
              className="space-y-1"
            >
              <div className="flex items-center justify-between px-2 py-0.5 rounded-lg bg-[#0D0E13]/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      customColor
                        ? customColor.dotClass
                        : isSelectedBank
                        ? 'bg-[#38BDF8]'
                        : 'bg-slate-600'
                    }`}
                  />
                  <span
                    className={`font-mono font-black text-[10px] ${
                      isSelectedBank ? soundTheme.accentText : 'text-slate-300'
                    }`}
                  >
                    {isAr ? `بنك ${bankNum} · Bank ${bankNum}` : `Bank ${bankNum}`}
                  </span>
                </div>
                <span className="font-mono text-[9px] text-slate-400">
                  B{bankNum} · 8
                </span>
              </div>

              <div className={`grid ${gridCols} gap-1.5 touch-pan-y`}>
                {bankPads.map((pad, idx) => {
                  const tierIdx = bankNum === 1 ? idx : 99 + idx;
                  const isLocked = !isSoundIndexUnlocked(tierIdx, isPro);
                  const isActive = activeSoundId === pad.id;
                  const txtColor = getPadTextColor(pad, isActive);
                  const ptrKey = `${keyPrefix}_${pad.id}`;
                  return (
                    <button
                      key={pad.id}
                      {...getPressProps(ptrKey, () => handlePadClick(pad), {
                        onLongPress: !isEditMode ? () => triggerPadLongPressEdit(pad) : undefined,
                      })}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`relative ${padSizeClass} rounded-[12px] flex flex-col justify-center items-center text-center px-1.5 active-press touch-pan-y ${getPadButtonClasses(pad, isActive)} ${isLocked ? 'opacity-75' : ''}`}
                    >
                      <span
                        className={`absolute top-1.5 start-1.5 w-2 h-2 rounded-full ${
                          isActive ? 'bg-emerald-400 shadow-[0_0_6px_#10B981]' : 'bg-[#0B0D12]/45'
                        }`}
                      />
                      {isLocked && (
                        <span className="absolute top-0.5 end-0.5 inline-flex items-center gap-0.5 px-1 rounded bg-[#050507] shadow-[0_0_8px_rgba(56,189,248,0.3)] text-[#BAE6FD] text-[7px] font-black">
                          <Lock className="w-2 h-2" />
                          PRO
                        </span>
                      )}
                      {!isLocked && (pad.octave ?? 0) !== 0 && (
                        <span className="absolute top-0.5 end-1 px-1 rounded bg-[#050507]/85 text-[#BAE6FD] font-mono text-[8px] font-black">
                          {(pad.octave ?? 0) > 0 ? `+${pad.octave}` : pad.octave}
                        </span>
                      )}
                      <span className={`font-black ${btnFonts.title} tracking-wide truncate w-full text-center leading-tight ${txtColor}`}>
                        {pad.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  const render64StylesScrollGrid = (mode: 'landscape' | 'portrait') => {
    const heightClass =
      mode === 'portrait'
        ? 'h-[290px] sm:h-[340px] md:h-[380px]'
        : 'h-[280px] sm:h-[315px] md:h-[350px] lg:h-[380px]';
    const gridCols = mode === 'portrait' ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 md:grid-cols-4';
    const padSizeClass = mode === 'portrait' ? portraitBtnSize : landscapeBtnSize;
    const keyPrefix = mode === 'portrait' ? 'p_sty' : 'l_sty';

    return (
      <div
        ref={styleScrollRef}
        className={`overflow-y-auto touch-pan-y stage-smooth-surface ${heightClass} pr-0.5 space-y-2`}
      >
        {STYLE_BANK_NUMBERS.map((bankNum) => {
          const bankPads = stylesPads.filter((p) => (p.page ?? 1) === bankNum);
          const customStyleColor = styleBankColors[bankNum] ? BANK_COLOR_PALETTE[styleBankColors[bankNum]] : null;
          const isSelectedBank = activeStyleBank === bankNum;
          return (
            <div
              key={`sty_sec_${mode}_${bankNum}`}
              ref={(el) => {
                styleBankRefs.current[bankNum] = el;
              }}
              className="space-y-1"
            >
              <div className="flex items-center justify-between px-2 py-0.5 rounded-lg bg-[#0D0E13]/95 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
                <div className="flex items-center gap-1.5">
                  <span
                    className={`w-2 h-2 rounded-full ${
                      customStyleColor
                        ? customStyleColor.dotClass
                        : isSelectedBank
                        ? 'bg-[#38BDF8]'
                        : 'bg-slate-600'
                    }`}
                  />
                  <span
                    className={`font-mono font-black text-[10px] ${
                      isSelectedBank ? styleTheme.accentText : 'text-slate-300'
                    }`}
                  >
                    {isAr ? `بنك ${bankNum} · Bank ${bankNum}` : `Bank ${bankNum}`}
                  </span>
                </div>
                <span className="font-mono text-[9px] text-slate-400">
                  B{bankNum} · 8
                </span>
              </div>

              <div className={`grid ${gridCols} gap-1.5 touch-pan-y`}>
                {bankPads.map((pad) => {
                  const isActive = activeStyleId === pad.id;
                  const txtColor = getPadTextColor(pad, isActive);
                  const ptrKey = `${keyPrefix}_${pad.id}`;
                  return (
                    <button
                      key={pad.id}
                      {...getPressProps(ptrKey, () => handlePadClick(pad), {
                        onLongPress: !isEditMode ? () => triggerPadLongPressEdit(pad) : undefined,
                      })}
                      onContextMenu={(e) => e.preventDefault()}
                      className={`relative ${padSizeClass} rounded-[12px] flex flex-col justify-center items-center text-center px-1.5 active-press touch-pan-y ${getPadButtonClasses(pad, isActive)}`}
                    >
                      <span
                        className={`absolute top-1.5 start-1.5 w-2 h-2 rounded-full ${
                          isActive ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-[#07090E]/55'
                        }`}
                      />
                      <span className={`font-bold ${btnFonts.title} tracking-wide truncate w-full text-center leading-tight ${txtColor}`}>
                        {pad.name}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <div
      onContextMenu={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
        }
      }}
      className="stage-smooth-surface touch-pan-y space-y-2.5 w-full select-none font-sans text-[#F8FAFC] antialiased tabular-nums"
    >
      
      {/* Slim Top Control Bar */}
      <div className="bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_28px_rgba(0,0,0,0.8)] rounded-[14px] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 touch-pan-y">
        
        {/* Left: Brand & Presets P1 - P4 */}
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="flex items-center gap-1.5">
            <div className={`w-6 h-6 rounded-md bg-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.22),0_2px_8px_rgba(0,0,0,0.7)] flex items-center justify-center text-[11px] ${theme.secondaryAccentText} font-black`}>
              &lt;
            </div>
            <span className="text-xs sm:text-sm font-black tracking-wider text-[#F8FAFC] font-mono">
              {activeBrand === 'yamaha' ? (
                <>YAMAHA <span className={theme.accentText}>PRO</span></>
              ) : (
                <>KORG &amp; YAMAHA <span className={theme.accentText}>PRO</span></>
              )}
            </span>
          </div>

          {/* Presets: P1 - P4 */}
          <div className="flex items-center gap-1">
            {(['P1', 'P2', 'P3', 'P4'] as const).map(p => {
              const isLocked = !canUseProFeature('preset_slots', isPro);
              const ptrKey = `top_preset_${p}`;
              return (
                <button
                  key={p}
                  {...getPressProps(ptrKey, () => {
                    if (isLocked) {
                      onRequirePro(isAr ? `أزرار البريسيت (${p})` : `Preset ${p}`);
                      return;
                    }
                    setActivePreset(p);
                    recallMemorySlot(p);
                  })}
                  className={`px-2 h-6 rounded-md font-mono font-bold text-[11px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_2px_6px_rgba(0,0,0,0.65)] ${
                    isLocked
                      ? 'bg-[#050507] text-neutral-500'
                      : activePreset === p
                      ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_12px_rgba(56,189,248,0.5)] font-black'
                      : 'bg-[#0D0E14] text-neutral-300 hover:bg-[#141418]'
                  }`}
                >
                  <span>{p}</span>
                  {isLocked && <Lock className="w-2.5 h-2.5 text-[#38BDF8]" />}
                </button>
              );
            })}
          </div>
        </div>

        {/* Right: Sound-Only Toggle, Scale Swap (in Sound-Only), USB Cable Connect, Orientation Switcher & Edit Mode */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setSoundOnlyMode((prev) => !prev)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-black transition-all active:scale-95 ${
              soundOnlyMode
                ? 'hardware-keycap-gold-active text-[#000000]'
                : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_4px_10px_rgba(0,0,0,0.65)]'
            }`}
            title={
              isAr
                ? 'تفعيل/إلغاء وضع تبديل الأصوات فقط (إخفاء الإيقاعات وعرض الـ 64 صوتاً مع التشريق أفقياً)'
                : 'Toggle Sound / Performance Only Mode (Hide Styles, show 64 Sounds + Scale side-by-side)'
            }
          >
            <Music className="w-3.5 h-3.5" />
            <span>{isAr ? 'أصوات فقط' : 'Sounds Only'}</span>
          </button>

          {soundOnlyMode && (
            <button
              type="button"
              onClick={() => setTashreeqSide((prev) => (prev === 'right' ? 'left' : 'right'))}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-[#0EA5E9]/20 text-[#7DD3FC] hover:bg-[#0EA5E9]/30 shadow-[inset_0_1px_0_rgba(125,211,252,0.22),0_4px_10px_rgba(0,0,0,0.65)] transition-all active:scale-95"
              title={isAr ? 'نقل علبة التشريق بين اليمين واليسار' : 'Swap Scale Box Left / Right'}
            >
              <ArrowLeftRight className="w-3.5 h-3.5" />
              <span>
                {tashreeqSide === 'right'
                  ? (isAr ? 'تشريق: يمين' : 'Scale: Right')
                  : (isAr ? 'تشريق: يسار' : 'Scale: Left')}
              </span>
            </button>
          )}

          <button
            onClick={async () => {
              const res = await midiEngine.initialize();
              const connected = midiEngine.hasConnectedOutput();
              setIsCableConnected(connected);
              setIsSysExBlocked(connected && !midiEngine.isSysExEnabled());
              if (connected) {
                showToast(
                  res.sysex
                    ? (isAr ? `متصل بـ SysEx: ${midiEngine.getSelectedOutputName()}` : `Connected (SysEx): ${midiEngine.getSelectedOutputName()}`)
                    : (isAr ? 'الكابل متصل لكن SysEx محظور! افتح الرابط في المتصفح مباشرة واضغط السماح بـ SysEx.' : 'USB connected, SysEx blocked by browser!')
                );
              } else {
                showToast(isAr ? 'أوصل كابل USB-MIDI بمنفذ USB DEVICE في الأورغ ثم اضغط هنا' : 'Plug USB-MIDI cable into USB DEVICE port then tap');
              }
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all active:scale-95 ${
              isCableConnected && !isSysExBlocked
                ? 'crystal-emerald-jewel text-white'
                : isCableConnected && isSysExBlocked
                ? 'crystal-orange-jewel text-white animate-pulse'
                : 'bg-[#1A1219] text-rose-300 hover:bg-[#241621] shadow-[inset_0_1px_0_rgba(244,63,94,0.24),0_4px_10px_rgba(0,0,0,0.65)]'
            }`}
            title={
              isCableConnected
                ? `${midiEngine.getSelectedOutputName()} (${isSysExBlocked ? 'SysEx Blocked' : 'SysEx OK'})`
                : (isAr ? 'حالة كابل MIDI والربط الفوري' : 'USB-MIDI Cable Status & Connect')
            }
          >
            <Usb className="w-3.5 h-3.5" />
            <span>
              {isCableConnected
                ? isSysExBlocked
                  ? (isAr ? 'SysEx محظور!' : 'No SysEx!')
                  : (isAr ? 'كابل متصل' : 'USB OK')
                : (isAr ? 'ربط الكابل' : 'Connect USB')}
            </span>
          </button>

          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all active:scale-95 ${
                isFullscreen
                  ? 'crystal-sapphire-jewel-active text-white'
                  : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_4px_10px_rgba(0,0,0,0.65)]'
              }`}
              title={isAr ? 'تثبيت الشاشة كاملة للمسرح ومنع خروج أشرطة المتصفح' : 'Lock Fullscreen Stage View'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5 text-[#38BDF8]" />}
              <span className="hidden sm:inline">
                {isFullscreen ? (isAr ? 'تصغير' : 'Exit Full') : (isAr ? 'تثبيت الشاشة' : 'Full Screen')}
              </span>
            </button>
          )}

          {!soundOnlyMode && (
            <button
              onClick={() => setLayoutMode(layoutMode === 'portrait' ? 'landscape' : 'portrait')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all active:scale-95 ${
                effectiveIsLandscape
                  ? 'crystal-sapphire-jewel-active text-white'
                  : 'bg-[#0D0E14] text-[#BAE6FD] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.18),0_4px_10px_rgba(0,0,0,0.65)]'
              }`}
              title={isAr ? 'تدوير الشاشة بين الوضع العامودي والأفقي' : 'Rotate screen between Portrait and Landscape'}
            >
              {effectiveIsLandscape ? (
                <>
                  <Smartphone className="w-3.5 h-3.5 text-white" />
                  <span>{isAr ? 'عامودي' : 'Portrait'}</span>
                </>
              ) : (
                <>
                  <RotateCcw className="w-3.5 h-3.5 text-[#38BDF8]" />
                  <span>{isAr ? 'أفقي 3 أعمدة' : '3-Col Stage'}</span>
                </>
              )}
            </button>
          )}

          <button
            onClick={() => {
              if (!canUseProFeature('edit_sound', isPro)) {
                onRequirePro(isAr ? 'تعديل الأزرار والأصوات (MSB / LSB / PC)' : 'Edit Sound Buttons');
                return;
              }
              setIsEditMode(!isEditMode);
            }}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-bold transition-all ${
              !isPro
                ? 'bg-[#090A0E] text-[#BAE6FD]/85 shadow-[inset_0_1px_0_rgba(56,189,248,0.12),0_4px_10px_rgba(0,0,0,0.65)]'
                : isEditMode
                ? 'crystal-orange-jewel text-white ring-2 ring-orange-300/80'
                : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_4px_10px_rgba(0,0,0,0.65)]'
            }`}
          >
            {isPro ? <Edit3 className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5 text-[#38BDF8]" />}
            <span className="hidden sm:inline">{isAr ? 'تعديل' : 'Edit'}</span>
            {!isPro && (
              <span className="px-1 py-0.2 rounded bg-[#38BDF8]/15 text-[9px] font-black text-[#BAE6FD]">PRO</span>
            )}
          </button>
        </div>

      </div>

      {/* ========================================================================= */}
      {/* SMART SOUND-ONLY PERFORMANCE MODE (وضع تبديل الأصوات فقط - أفقياً مع التشريق) */}
      {/* ========================================================================= */}
      {soundOnlyMode ? (
        <div dir="ltr" className="grid grid-cols-12 gap-2 sm:gap-2.5 items-stretch touch-pan-y">

          {/* 64 SOUNDS PANEL (Left when tashreeqSide==='right', Right when tashreeqSide==='left') */}
          <div
            className={`${
              tashreeqSide === 'right' ? 'order-1' : 'order-2'
            } col-span-7 md:col-span-7 lg:col-span-8 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-gold rounded-[14px] p-2 sm:p-2.5 flex flex-col justify-between space-y-2 touch-pan-y min-w-0`}
          >
            <div className="flex items-center justify-between gap-1 pb-1.5">
              <span className={`font-mono font-black text-[11px] sm:text-xs ${soundTheme.accentText} uppercase tracking-wider flex items-center gap-1.5 truncate`}>
                <Music className={`w-3.5 h-3.5 shrink-0 ${soundTheme.accentText}`} />
                <span className="truncate">
                  {isAr ? `الأصـوات (64) · B${activeSoundBank}` : `SOUNDS (64) · B${activeSoundBank}`}
                </span>
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsBankColorPickerOpen((prev) => !prev)}
                  className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold flex items-center gap-1 transition-all ${
                    isBankColorPickerOpen
                      ? 'crystal-sapphire-jewel-active text-white'
                      : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? `تلوين بنك B${activeSoundBank}` : `Pick color for Bank B${activeSoundBank}`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                      bankColors[activeSoundBank]
                        ? BANK_COLOR_PALETTE[bankColors[activeSoundBank]].dotClass
                        : 'bg-[#38BDF8]'
                    }`}
                  />
                  <Palette className="w-2.5 h-2.5" />
                </button>
                <span className="hidden sm:inline text-[10px] font-mono text-slate-400">
                  {activeBrand === 'yamaha'
                    ? `XG · Ch${channels.upper1 || 1}`
                    : keyboardMode === 'kronos'
                    ? 'Ch 1 · Prog'
                    : `Ch ${performanceChannel} · Perf`}
                </span>
              </div>
            </div>

            {isBankColorPickerOpen && (
              <div className="flex flex-wrap items-center justify-between gap-1 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2 py-1.5">
                <span className="text-[9px] font-bold text-slate-300">
                  {isAr ? `لون B${activeSoundBank}:` : `B${activeSoundBank} Color:`}
                </span>
                <div className="flex flex-wrap items-center gap-1">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = bankColors[activeSoundBank] === opt.id;
                    return (
                      <button
                        key={`so_clr_${opt.id}`}
                        type="button"
                        onClick={() => setCustomBankColor(activeSoundBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-4 h-4 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {bankColors[activeSoundBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomBankColor(activeSoundBank, null)}
                      className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[9px] text-slate-300 hover:text-white shadow-sm"
                      title={isAr ? 'استعادة الافتراضي' : 'Reset'}
                    >
                      ↺
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Single-Row Sound Bank Jump Tabs (B1 - B8) */}
            <div dir="ltr" className="grid grid-cols-8 gap-1 touch-pan-y">
              {SOUND_BANK_NUMBERS.map((bankNum) => {
                const isSelected = activeSoundBank === bankNum;
                const customColor = bankColors[bankNum] ? BANK_COLOR_PALETTE[bankColors[bankNum]] : null;
                return (
                  <button
                    key={`so_snd_bank_${bankNum}`}
                    type="button"
                    {...getPressProps(`so_snd_b_${bankNum}`, () => jumpToSoundBank(bankNum))}
                    className={`relative py-1 rounded-lg font-mono font-black text-[10px] active-press touch-pan-y ${
                      customColor
                        ? isSelected
                          ? customColor.tabActive
                          : customColor.tabInactive
                        : isSelected
                        ? `${soundTheme.pillActive} font-black`
                        : 'hardware-keycap-dark text-slate-300 hover:text-[#BAE6FD]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 end-0.5 w-1.5 h-1.5 rounded-full ${
                        isSelected
                          ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]'
                          : 'bg-slate-600/40'
                      }`}
                    />
                    B{bankNum}
                  </button>
                );
              })}
            </div>

            {/* Smooth Scrollable 64 Sounds (16 visible on tablet) */}
            {render64SoundsScrollGrid('sound-only')}

            {/* STS 1 - 4 */}
            <div className="pt-1.5 flex items-center justify-between gap-1 text-[10px] font-mono touch-pan-y">
              {[1, 2, 3, 4].map(sts => {
                const ptrKey = `so_sts_${sts}`;
                return (
                <button
                  key={sts}
                  {...getPressProps(ptrKey, () => {
                    midiEngine.sendSTS(sts as any);
                    showToast(`STS ${sts}`);
                  })}
                  className="flex-1 py-1 rounded-lg bg-gradient-to-b from-[#14151C] to-[#08090D] hover:brightness-110 shadow-[inset_0_1px_0_rgba(245,208,97,0.18),0_4px_10px_rgba(0,0,0,0.7)] text-[#F5D061] font-bold text-center active-press touch-pan-y"
                >
                  STS {sts}
                </button>
                );
              })}
            </div>
          </div>

          {/* SCALE / QUARTER-TONE BOX PANEL (Side-by-Side Left or Right, Never Bottom) */}
          <div
            className={`${
              tashreeqSide === 'right' ? 'order-2' : 'order-1'
            } col-span-5 md:col-span-5 lg:col-span-4 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[14px] p-2 sm:p-2.5 flex flex-col justify-between space-y-1.5 min-w-0`}
          >
            {/* Header + Swap Left/Right + Quick Controls */}
            <div className="bg-gradient-to-b from-[#0C0D12] to-[#06070A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_4px_12px_rgba(0,0,0,0.65)] rounded-[12px] py-1 px-1.5 sm:px-2 flex flex-wrap items-center justify-between gap-1 text-xs">
              <span className={`text-[10px] sm:text-[11px] ${theme.accentText} font-black truncate max-w-full`}>
                {getActiveMaqamLabel(activeTunedNotes, isAr)}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setTashreeqSide((prev) => (prev === 'right' ? 'left' : 'right'))}
                  className="px-1.5 py-0.5 rounded bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 text-[#38BDF8] text-[9px] font-black flex items-center gap-0.5 active:scale-95 shadow-sm"
                  title={isAr ? 'تبديل مكان علبة التشريق يمين / يسار' : 'Move Scale Box Left / Right'}
                >
                  <ArrowLeftRight className="w-2.5 h-2.5" />
                  <span className="hidden sm:inline">
                    {tashreeqSide === 'right' ? (isAr ? 'يسار' : 'Left') : (isAr ? 'يمين' : 'Right')}
                  </span>
                </button>
                <button
                  onClick={() => sendScaleAndToast(tunings, isAr ? 'تم إرسال التشريق للكورج' : 'Tashreeq Sent')}
                  className="px-1.5 py-0.5 rounded bg-[#0284C7]/25 hover:bg-[#0284C7]/45 text-[#7DD3FC] text-[9px] font-bold flex items-center gap-0.5 shadow-sm"
                  title={isAr ? 'إعادة إرسال SysEx للكورج' : 'Send SysEx'}
                >
                  <Send className="w-2.5 h-2.5" />
                </button>
                <button
                  onClick={resetTashreeq}
                  className="px-1.5 py-0.5 rounded bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-[9px] font-black shadow-sm"
                  title={isAr ? 'تصفير التشريق' : 'Reset'}
                >
                  0¢
                </button>
              </div>
            </div>

            {isSysExBlocked && (
              <div className="bg-red-950/60 shadow-[inset_0_1px_0_rgba(248,113,113,0.2)] rounded-lg px-2 py-1 text-[9px] text-red-100 space-y-1">
                <div>
                  {isAr
                    ? 'صلاحية SysEx محجوبة في المتصفح.'
                    : 'SysEx blocked by browser.'}
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    onClick={async () => {
                      const res = await midiEngine.initialize();
                      setIsSysExBlocked(midiEngine.hasConnectedOutput() && !res.sysex);
                      sendScaleAndToast(tunings, isAr ? 'تمت إعادة المحاولة وإرسال التشريق' : 'Retried & sent');
                    }}
                    className="px-1.5 py-0.5 rounded bg-[#38BDF8] text-[#0B0D12] font-bold"
                  >
                    {isAr ? 'السماح بـ SysEx' : 'Allow SysEx'}
                  </button>
                </div>
              </div>
            )}

            {/* 12-Key Blue & Black Scale Box */}
            {renderBlueBlackScaleKeys('h-36 sm:h-44 md:h-48', 'h-20 sm:h-26 md:h-28')}

            {/* Ready Maqam Combos */}
            <div dir="ltr" className="grid grid-cols-2 sm:grid-cols-5 gap-1 touch-pan-y">
              {[
                { id: 'do_fa', label: 'DO#+FA#', notes: ['C#', 'F#'] as NoteName[] },
                { id: 'mi_la', label: 'MI+LA', notes: ['E', 'A'] as NoteName[] },
                { id: 'si_mi', label: 'SI+MI', notes: ['B', 'E'] as NoteName[] },
                { id: 're_la', label: 'RE+LA', notes: ['D', 'A'] as NoteName[] },
                { id: 'si_fa', label: 'SI+FA#', notes: ['B', 'F#'] as NoteName[] },
              ].map((c, idx) => {
                const isLocked = !isPro && idx >= 2;
                const isComboActive = c.notes.every(n => tunings[n]?.isQuarterTone) && activeTunedNotes.length === c.notes.length;
                const ptrKey = `so_combo_${c.id}`;
                return (
                  <button
                    key={c.id}
                    {...getPressProps(ptrKey, () => {
                      if (isLocked) {
                        onRequirePro(c.label);
                        return;
                      }
                      applyCombo(c.notes, c.label);
                    })}
                    className={`relative py-1 rounded-md font-mono font-black text-[8px] sm:text-[9px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                      isLocked
                        ? 'bg-[#050507] text-neutral-500 opacity-75'
                        : isComboActive
                        ? theme.pillActive
                        : 'bg-[#0C0D12] hover:bg-[#141418] text-slate-200'
                    }`}
                  >
                    {isLocked && <Lock className="w-2 h-2 text-[#38BDF8] shrink-0" />}
                    <span className="truncate">{c.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Memory P0 - P7 + SAVE */}
            <div dir="ltr" className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1 touch-pan-y">
              <div className="grid grid-cols-4 sm:grid-cols-8 gap-0.5 flex-1">
                {['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((p) => {
                  const isLocked = !canUseProFeature('preset_slots', isPro);
                  const ptrKey = `so_mem_${p}`;
                  return (
                    <button
                      key={p}
                      {...getPressProps(ptrKey, () => recallMemorySlot(p))}
                      className={`py-1 rounded font-mono font-bold text-[9px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                        isLocked
                          ? 'bg-[#050507] text-neutral-500'
                          : activeMemorySlot === p
                          ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                          : 'bg-[#0C0D12] text-slate-300'
                      }`}
                    >
                      <span>{p}</span>
                      {isLocked && <Lock className="w-2 h-2 text-[#38BDF8]" />}
                    </button>
                  );
                })}
              </div>
              <button
                {...getPressProps('so_save_mem', saveMemorySlot)}
                className="px-2 py-1 rounded bg-[#0C0D12] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] text-[#BAE6FD] font-mono font-bold text-[9px] flex items-center justify-center gap-0.5 shrink-0 touch-pan-y"
                title={isAr ? `حفظ التشريق في ${activeMemorySlot}` : `Save to ${activeMemorySlot}`}
              >
                {isPro ? <Save className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5 text-[#38BDF8]" />}
                <span>SAVE</span>
              </button>
            </div>
          </div>

        </div>
      ) : effectiveIsLandscape ? (
        /* ========================================================================= */
        /* LAYOUT 1 (NORMAL MODE): HORIZONTAL 3-COLUMN STAGE                         */
        /* [ LEFT: 64 SOUNDS ] | [ CENTER: BLUE/BLACK SCALE BOX + MAQAMS ] | [ RIGHT: 64 STYLES ] */
        /* ========================================================================= */
        <div dir="ltr" className="grid grid-cols-12 gap-2.5 items-stretch touch-pan-y">

          {/* LEFT COLUMN: SOUNDS (64 Sounds · B1-B8) */}
          <div className="col-span-4 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-gold rounded-[14px] p-2.5 flex flex-col justify-between space-y-2 touch-pan-y">
            <div className="flex items-center justify-between pb-1.5">
              <span className={`font-mono font-black text-xs ${soundTheme.accentText} uppercase tracking-wider flex items-center gap-1.5`}>
                <Music className={`w-3.5 h-3.5 ${soundTheme.accentText}`} />
                <span>{isAr ? `الأصـوات (64 · B${activeSoundBank})` : `SOUNDS (64 · B${activeSoundBank})`}</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsBankColorPickerOpen((prev) => !prev)}
                  className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold flex items-center gap-1 transition-all ${
                    isBankColorPickerOpen
                      ? 'crystal-sapphire-jewel-active text-white'
                      : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? `تلوين بنك B${activeSoundBank}` : `Pick color for Bank B${activeSoundBank}`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                      bankColors[activeSoundBank]
                        ? BANK_COLOR_PALETTE[bankColors[activeSoundBank]].dotClass
                        : 'bg-[#38BDF8]'
                    }`}
                  />
                  <Palette className="w-2.5 h-2.5" />
                </button>
                <span className="text-[10px] font-mono text-slate-400">
                  {activeBrand === 'yamaha'
                    ? `XG · Ch${channels.upper1 || 1}`
                    : keyboardMode === 'kronos'
                    ? 'Ch 1 · Prog'
                    : `Ch ${performanceChannel} · Perf`}
                </span>
              </div>
            </div>

            {isBankColorPickerOpen && (
              <div className="flex flex-wrap items-center justify-between gap-1 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2 py-1.5">
                <span className="text-[9px] font-bold text-slate-300">
                  {isAr ? `لون B${activeSoundBank}:` : `B${activeSoundBank} Color:`}
                </span>
                <div className="flex items-center gap-1">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = bankColors[activeSoundBank] === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setCustomBankColor(activeSoundBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-4 h-4 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {bankColors[activeSoundBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomBankColor(activeSoundBank, null)}
                      className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[9px] text-slate-300 hover:text-white shadow-sm"
                      title={isAr ? 'استعادة الافتراضي' : 'Reset'}
                    >
                      ↺
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Sound Banks Jump Switcher (B1–B8) */}
            <div dir="ltr" className="grid grid-cols-8 gap-1 touch-pan-y">
              {SOUND_BANK_NUMBERS.map((bankNum) => {
                const isSelected = activeSoundBank === bankNum;
                const customColor = bankColors[bankNum] ? BANK_COLOR_PALETTE[bankColors[bankNum]] : null;
                return (
                  <button
                    key={`snd_bank_l_${bankNum}`}
                    type="button"
                    {...getPressProps(`l_snd_b_${bankNum}`, () => jumpToSoundBank(bankNum))}
                    className={`relative py-1 rounded-lg font-mono font-black text-[10px] active-press touch-pan-y ${
                      customColor
                        ? isSelected
                          ? customColor.tabActive
                          : customColor.tabInactive
                        : isSelected
                        ? `${soundTheme.pillActive} font-black`
                        : 'hardware-keycap-dark text-slate-300 hover:text-[#BAE6FD]'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 end-0.5 w-1.5 h-1.5 rounded-full ${
                        isSelected
                          ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]'
                          : 'bg-slate-600/40'
                      }`}
                    />
                    B{bankNum}
                  </button>
                );
              })}
            </div>

            {/* Smooth Scrollable 64 Sound Buttons */}
            {render64SoundsScrollGrid('landscape')}

            {/* STS 1 - 4 */}
            <div className="pt-1.5 flex items-center justify-between gap-1 text-[10px] font-mono touch-pan-y">
              {[1, 2, 3, 4].map(sts => {
                const ptrKey = `l_sts_${sts}`;
                return (
                <button
                  key={sts}
                  {...getPressProps(ptrKey, () => {
                    midiEngine.sendSTS(sts as any);
                    showToast(`STS ${sts}`);
                  })}
                  className="flex-1 py-1 rounded-lg bg-gradient-to-b from-[#14151C] to-[#08090D] hover:brightness-110 shadow-[inset_0_1px_0_rgba(245,208,97,0.18),0_4px_10px_rgba(0,0,0,0.7)] text-[#F5D061] font-bold text-center active-press touch-pan-y"
                >
                  STS {sts}
                </button>
                );
              })}
            </div>
          </div>

          {/* CENTER COLUMN: REAL BLUE/BLACK SCALE BOX & MAQAM PRESETS (UNCHANGED) */}
          <div className="col-span-4 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[14px] p-2.5 flex flex-col justify-between space-y-1.5">
            {/* LCD Readout + Quick Hear/Send/Reset */}
            <div className="bg-gradient-to-b from-[#0C0D12] to-[#06070A] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_4px_12px_rgba(0,0,0,0.65)] rounded-[12px] py-1 px-2 flex items-center justify-between gap-1 text-xs">
              <span className={`text-[11px] ${theme.accentText} font-black truncate`}>
                {getActiveMaqamLabel(activeTunedNotes, isAr)}
              </span>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => sendScaleAndToast(tunings, isAr ? 'تم إرسال التشريق للكورج' : 'Tashreeq Sent')}
                  className="px-1.5 py-0.5 rounded bg-[#0284C7]/25 hover:bg-[#0284C7]/45 text-[#7DD3FC] text-[9px] font-bold flex items-center gap-0.5 shadow-sm"
                  title={isAr ? 'إعادة إرسال SysEx للكورج' : 'Send SysEx'}
                >
                  <Send className="w-2.5 h-2.5" />
                </button>
                <button
                  onClick={resetTashreeq}
                  className="px-1.5 py-0.5 rounded bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-[9px] font-black shadow-sm"
                  title={isAr ? 'تصفير التشريق' : 'Reset'}
                >
                  0¢
                </button>
              </div>
            </div>

            {isSysExBlocked && (
              <div className="bg-red-950/60 shadow-[inset_0_1px_0_rgba(248,113,113,0.2)] rounded-lg px-2 py-1 text-[9px] text-red-100 space-y-1">
                <div>
                  {isAr
                    ? 'صلاحية SysEx محجوبة في المتصفح. افتح الرابط مباشرة في متصفح يدعم Web MIDI واضغط «سماح».'
                    : 'SysEx is blocked by browser. Open directly in a Web MIDI browser and allow MIDI SysEx.'}
                </div>
                <div className="flex flex-wrap gap-1">
                  <button
                    onClick={async () => {
                      const res = await midiEngine.initialize();
                      setIsSysExBlocked(midiEngine.hasConnectedOutput() && !res.sysex);
                      sendScaleAndToast(tunings, isAr ? 'تمت إعادة المحاولة وإرسال التشريق' : 'Retried & sent');
                    }}
                    className="px-1.5 py-0.5 rounded bg-[#38BDF8] text-[#0B0D12] font-bold"
                  >
                    {isAr ? 'طلب صلاحية SysEx' : 'Allow SysEx'}
                  </button>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(window.location.href).catch(() => {});
                      showToast(isAr ? 'تم نسخ الرابط' : 'URL copied');
                    }}
                    className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[#BAE6FD] shadow-sm font-bold"
                  >
                    {isAr ? 'نسخ الرابط' : 'Copy URL'}
                  </button>
                </div>
              </div>
            )}

            {/* 12-Key Blue & Black Scale Box */}
            {renderBlueBlackScaleKeys('h-32 sm:h-36', 'h-20 sm:h-22')}

            {/* Ready Maqam Combos */}
            <div dir="ltr" className="grid grid-cols-5 gap-1 touch-pan-y">
              {[
                { id: 'do_fa', label: 'DO#+FA#', notes: ['C#', 'F#'] as NoteName[] },
                { id: 'mi_la', label: 'MI+LA', notes: ['E', 'A'] as NoteName[] },
                { id: 'si_mi', label: 'SI+MI', notes: ['B', 'E'] as NoteName[] },
                { id: 're_la', label: 'RE+LA', notes: ['D', 'A'] as NoteName[] },
                { id: 'si_fa', label: 'SI+FA#', notes: ['B', 'F#'] as NoteName[] },
              ].map((c, idx) => {
                const isLocked = !isPro && idx >= 2;
                const isComboActive = c.notes.every(n => tunings[n]?.isQuarterTone) && activeTunedNotes.length === c.notes.length;
                const ptrKey = `l_combo_${c.id}`;
                return (
                  <button
                    key={c.id}
                    {...getPressProps(ptrKey, () => {
                      if (isLocked) {
                        onRequirePro(c.label);
                        return;
                      }
                      applyCombo(c.notes, c.label);
                    })}
                    className={`relative py-1 rounded-md font-mono font-black text-[9px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                      isLocked
                        ? 'bg-[#050507] text-neutral-500 opacity-75'
                        : isComboActive
                        ? theme.pillActive
                        : 'bg-[#0C0D12] hover:bg-[#141418] text-slate-200'
                    }`}
                  >
                    {isLocked && <Lock className="w-2 h-2 text-[#38BDF8] shrink-0" />}
                    <span>{c.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Memory P0 - P7 + SAVE */}
            <div dir="ltr" className="flex items-center gap-1 touch-pan-y">
              <div className="grid grid-cols-8 gap-0.5 flex-1">
                {['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((p) => {
                  const isLocked = !canUseProFeature('preset_slots', isPro);
                  const ptrKey = `l_mem_${p}`;
                  return (
                    <button
                      key={p}
                      {...getPressProps(ptrKey, () => recallMemorySlot(p))}
                      className={`py-1 rounded font-mono font-bold text-[9px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                        isLocked
                          ? 'bg-[#050507] text-neutral-500'
                          : activeMemorySlot === p
                          ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                          : 'bg-[#0C0D12] text-slate-300'
                      }`}
                    >
                      <span>{p}</span>
                      {isLocked && <Lock className="w-2 h-2 text-[#38BDF8]" />}
                    </button>
                  );
                })}
              </div>
              <button
                {...getPressProps('l_save_mem', saveMemorySlot)}
                className="px-2 py-1 rounded bg-[#0C0D12] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] text-[#BAE6FD] font-mono font-bold text-[9px] flex items-center gap-0.5 shrink-0 touch-pan-y"
                title={isAr ? `حفظ التشريق في ${activeMemorySlot}` : `Save to ${activeMemorySlot}`}
              >
                {isPro ? <Save className="w-2.5 h-2.5" /> : <Lock className="w-2.5 h-2.5 text-[#38BDF8]" />}
                <span>SAVE</span>
              </button>
            </div>

          </div>

          {/* RIGHT COLUMN: STYLES (64 Styles · B1-B8) */}
          <div className="col-span-4 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[14px] p-2.5 flex flex-col justify-between space-y-2 touch-pan-y">
            <div className="flex items-center justify-between pb-1.5">
              <span className={`font-mono font-black text-xs ${styleTheme.accentText} uppercase tracking-wider flex items-center gap-1.5`}>
                <Radio className={`w-3.5 h-3.5 ${styleTheme.accentText}`} />
                <span>{isAr ? `الإيقاعات (64 · B${activeStyleBank})` : `STYLES (64 · B${activeStyleBank})`}</span>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setIsStyleBankColorPickerOpen((prev) => !prev)}
                  className={`px-1.5 py-0.5 rounded-md text-[9px] font-bold flex items-center gap-1 transition-all ${
                    isStyleBankColorPickerOpen
                      ? 'crystal-sapphire-jewel-active text-white'
                      : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                  }`}
                  title={isAr ? `تلوين بنك الإيقاع B${activeStyleBank}` : `Pick color for Style Bank B${activeStyleBank}`}
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                      styleBankColors[activeStyleBank]
                        ? BANK_COLOR_PALETTE[styleBankColors[activeStyleBank]].dotClass
                        : 'bg-[#38BDF8]'
                    }`}
                  />
                  <Palette className="w-2.5 h-2.5" />
                </button>
                <button
                  {...getPressProps('l_start_stop', () => {
                    const next = !isPlayingRhythm;
                    setIsPlayingRhythm(next);
                    if (activeBrand === 'yamaha') {
                      sendYamahaStyleStartStop(next ? 'start' : 'stop', yamahaModel);
                    } else {
                      midiEngine.sendArrangerCommand(next ? 'start' : 'stop');
                    }
                  })}
                  className={`px-3 py-1 rounded-lg text-[10px] font-black flex items-center gap-1.5 active-press touch-pan-y text-white ${
                    isPlayingRhythm
                      ? 'crystal-ruby-jewel-active animate-pulse'
                      : 'crystal-emerald-jewel'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${isPlayingRhythm ? 'bg-white' : 'bg-emerald-100'}`} />
                  {isPlayingRhythm ? <Square className="w-2.5 h-2.5 fill-current" /> : <Play className="w-2.5 h-2.5 fill-current" />}
                  <span>{isPlayingRhythm ? 'STOP' : 'START'}</span>
                </button>
              </div>
            </div>

            {isStyleBankColorPickerOpen && (
              <div className="flex flex-wrap items-center justify-between gap-1 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2 py-1.5">
                <span className="text-[9px] font-bold text-slate-300">
                  {isAr ? `لون B${activeStyleBank}:` : `B${activeStyleBank} Color:`}
                </span>
                <div className="flex items-center gap-1">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = styleBankColors[activeStyleBank] === opt.id;
                    return (
                      <button
                        key={`l_sty_clr_${opt.id}`}
                        type="button"
                        onClick={() => setCustomStyleBankColor(activeStyleBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-4 h-4 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {styleBankColors[activeStyleBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomStyleBankColor(activeStyleBank, null)}
                      className="px-1.5 py-0.5 rounded bg-[#0D0E14] text-[9px] text-slate-300 hover:text-white shadow-sm"
                      title={isAr ? 'استعادة الافتراضي' : 'Reset'}
                    >
                      ↺
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Style Banks Jump Switcher (B1 - B8) */}
            <div className="grid grid-cols-8 gap-1 touch-pan-y">
              {STYLE_BANK_NUMBERS.map((bankNum) => {
                const isSelected = activeStyleBank === bankNum;
                const customStyleColor = styleBankColors[bankNum] ? BANK_COLOR_PALETTE[styleBankColors[bankNum]] : null;
                const ptrKey = `l_sty_b_${bankNum}`;
                return (
                  <button
                    key={`sty_bank_l_${bankNum}`}
                    type="button"
                    {...getPressProps(ptrKey, () => jumpToStyleBank(bankNum))}
                    className={`relative py-1 rounded-lg font-mono font-black text-[10px] active-press touch-pan-y ${
                      customStyleColor
                        ? isSelected
                          ? customStyleColor.tabActive
                          : customStyleColor.tabInactive
                        : isSelected
                        ? `${styleTheme.pillActive} font-black`
                        : 'hardware-keycap-dark text-slate-300 hover:text-white'
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 end-0.5 w-1.5 h-1.5 rounded-full ${
                        isSelected
                          ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]'
                          : 'bg-slate-600/40'
                      }`}
                    />
                    B{bankNum}
                  </button>
                );
              })}
            </div>

            {/* Smooth Scrollable 64 Style Buttons */}
            {render64StylesScrollGrid('landscape')}

            {/* Variations / Main A-D (Sapphire Crystal Glow) & Break (Cyan Crystal Glow) */}
            <div className="pt-1.5 flex items-center justify-between gap-1 text-[10px] font-mono touch-pan-y">
              {([1, 2, 3, 4] as const).map(v => {
                const isVarActive = activeVariation === v;
                const varLabel = activeBrand === 'yamaha' ? ['A', 'B', 'C', 'D'][v - 1] : `V${v}`;
                const ptrKey = `l_var_${v}`;
                return (
                  <button
                    key={v}
                    {...getPressProps(ptrKey, () => {
                      setActiveVariation(v);
                      if (activeBrand === 'yamaha') {
                        sendYamahaStyleControl('variation', v, yamahaModel);
                        showToast(`Main ${['A', 'B', 'C', 'D'][v - 1]}`);
                      } else {
                        midiEngine.sendStyleElement('variation', v);
                        showToast(`Variation ${v}`);
                      }
                    })}
                    className={`relative flex-1 py-1 rounded-lg font-black text-center active-press touch-pan-y ${
                      isVarActive
                        ? 'crystal-sapphire-jewel-active text-[#FFFFFF]'
                        : 'crystal-sapphire-jewel text-sky-100'
                    }`}
                  >
                    {varLabel}
                  </button>
                );
              })}
              <button
                {...getPressProps('l_brk', () => {
                  if (activeBrand === 'yamaha') {
                    sendYamahaStyleControl('break', 1, yamahaModel);
                  } else {
                    midiEngine.sendStyleElement('break', 1);
                  }
                  showToast('Break');
                })}
                className="px-2.5 py-1 rounded-lg crystal-cyan-jewel text-cyan-100 font-black text-center active-press touch-pan-y"
              >
                BRK
              </button>
            </div>
          </div>

        </div>
      ) : (
        /* ========================================================================= */
        /* LAYOUT 2 (NORMAL MODE): VERTICAL PHONE / TABLET PORTRAIT VIEW             */
        /* Preserved tabs: Sounds | Styles | All-in-One + Sticky Bottom Scale Box    */
        /* ========================================================================= */
        <div className="space-y-3 w-full touch-pan-y">
          
          {/* Vertical Phone Section Switcher */}
          <div className="grid grid-cols-3 gap-1.5 p-1 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md rounded-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_8px_24px_rgba(0,0,0,0.8)] touch-pan-y">
            <button
              {...getPressProps('p_sec_sounds', () => setPortraitSection('sounds'))}
              className={`py-2 rounded-[10px] font-bold text-xs flex items-center justify-center gap-1.5 active-press touch-pan-y ${
                portraitSection === 'sounds'
                  ? 'hardware-keycap-gold-active text-[#000000] font-black'
                  : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.12)]'
              }`}
            >
              <Music className="w-3.5 h-3.5" />
              <span>{isAr ? `الأصـوات (64)` : `Sounds (64)`}</span>
            </button>

            <button
              {...getPressProps('p_sec_styles', () => setPortraitSection('styles'))}
              className={`py-2 rounded-[10px] font-bold text-xs flex items-center justify-center gap-1.5 active-press touch-pan-y ${
                portraitSection === 'styles'
                  ? 'crystal-sapphire-jewel-active text-white font-black'
                  : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.12)]'
              }`}
            >
              <Radio className="w-3.5 h-3.5" />
              <span>{isAr ? `الإيقاعات (64)` : `Styles (64)`}</span>
            </button>

            <button
              {...getPressProps('p_sec_all', () => setPortraitSection('all'))}
              className={`py-2 rounded-[10px] font-bold text-xs flex items-center justify-center gap-1.5 active-press touch-pan-y ${
                portraitSection === 'all'
                  ? 'crystal-emerald-jewel-active text-white font-black'
                  : 'bg-[#0D0E14] text-[#6EE7B7] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(52,211,153,0.12)]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isAr ? 'الكل معاً' : 'All-in-One'}</span>
            </button>
          </div>

          {/* Sound / Style Button Matrix */}
          <div className="bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-gold rounded-[14px] p-2.5 sm:p-3 space-y-2 touch-pan-y">
            
            <div className="flex items-center justify-between text-xs pb-1.5">
              <span className="font-bold text-[#F8FAFC] flex items-center gap-1.5">
                {portraitSection === 'sounds' ? (
                  <>
                    <Music className={`w-3.5 h-3.5 ${soundTheme.accentText}`} />
                    <span className={soundTheme.accentText}>{isAr ? `أزرار الأصوات (64) · B${activeSoundBank}` : `Sounds (64) · Bank B${activeSoundBank}`}</span>
                  </>
                ) : portraitSection === 'styles' ? (
                  <>
                    <Radio className={`w-3.5 h-3.5 ${styleTheme.accentText}`} />
                    <span className={styleTheme.accentText}>{isAr ? `أزرار الإيقاعات (64) · B${activeStyleBank}` : `Styles (64) · Bank B${activeStyleBank}`}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className={`w-3.5 h-3.5 ${theme.secondaryAccentText}`} />
                    <span>{isAr ? `الأصوات (64) والإيقاعات (64)` : `64 Sounds & 64 Styles`}</span>
                  </>
                )}
              </span>

              <div className="flex items-center gap-1.5">
                {(portraitSection === 'sounds' || portraitSection === 'all') && (
                  <button
                    type="button"
                    {...getPressProps('p_color_picker', () =>
                      setIsBankColorPickerOpen((prev) => !prev)
                    )}
                    className={`px-2 py-1 rounded-md text-[10px] font-bold flex items-center gap-1 transition-all touch-pan-y ${
                      isBankColorPickerOpen
                        ? 'crystal-sapphire-jewel-active text-white'
                        : 'bg-[#0D0E14] text-[#F5D061] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(245,208,97,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                    }`}
                    title={isAr ? `تلوين بنك الأصوات B${activeSoundBank}` : `Color Sound Bank B${activeSoundBank}`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                        bankColors[activeSoundBank]
                          ? BANK_COLOR_PALETTE[bankColors[activeSoundBank]].dotClass
                          : 'bg-[#F5D061]'
                      }`}
                    />
                    <Palette className="w-3 h-3" />
                    <span className="hidden sm:inline">{isAr ? 'لون الصوت' : 'Sound Color'}</span>
                  </button>
                )}

                {(portraitSection === 'styles' || portraitSection === 'all') && (
                  <button
                    type="button"
                    {...getPressProps('p_sty_color_picker', () =>
                      setIsStyleBankColorPickerOpen((prev) => !prev)
                    )}
                    className={`px-2 py-1 rounded-md text-[10px] font-bold flex items-center gap-1 transition-all touch-pan-y ${
                      isStyleBankColorPickerOpen
                        ? 'crystal-sapphire-jewel-active text-white'
                        : 'bg-[#0D0E14] text-[#7DD3FC] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)]'
                    }`}
                    title={isAr ? `تلوين بنك الإيقاع B${activeStyleBank}` : `Color Style Bank B${activeStyleBank}`}
                  >
                    <span
                      className={`w-2.5 h-2.5 rounded-full shadow-[0_0_0_1px_rgba(255,255,255,0.45)] ${
                        styleBankColors[activeStyleBank]
                          ? BANK_COLOR_PALETTE[styleBankColors[activeStyleBank]].dotClass
                          : 'bg-[#38BDF8]'
                      }`}
                    />
                    <Palette className="w-3 h-3" />
                    <span className="hidden sm:inline">{isAr ? 'لون الإيقاع' : 'Style Color'}</span>
                  </button>
                )}

                {(portraitSection === 'styles' || portraitSection === 'all') && (
                  <button
                    {...getPressProps('p_start_stop', () => {
                      const next = !isPlayingRhythm;
                      setIsPlayingRhythm(next);
                      if (activeBrand === 'yamaha') {
                        sendYamahaStyleStartStop(next ? 'start' : 'stop', yamahaModel);
                      } else {
                        midiEngine.sendArrangerCommand(next ? 'start' : 'stop');
                      }
                    })}
                    className={`px-3 py-1 rounded-lg text-[11px] font-black flex items-center gap-1.5 active-press touch-pan-y text-white ${
                      isPlayingRhythm
                        ? 'crystal-ruby-jewel-active animate-pulse'
                        : 'crystal-emerald-jewel'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${isPlayingRhythm ? 'bg-white' : 'bg-emerald-100'}`} />
                    {isPlayingRhythm ? <Square className="w-3 h-3 fill-current" /> : <Play className="w-3 h-3 fill-current" />}
                    <span>{isPlayingRhythm ? 'STOP' : 'START'}</span>
                  </button>
                )}
              </div>
            </div>

            {isBankColorPickerOpen && (portraitSection === 'sounds' || portraitSection === 'all') && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2.5 py-2">
                <span className="text-[11px] font-bold text-slate-200">
                  {isAr ? `لون بنك الأصوات B${activeSoundBank}:` : `Sound Bank B${activeSoundBank} Color:`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = bankColors[activeSoundBank] === opt.id;
                    return (
                      <button
                        key={`p_clr_${opt.id}`}
                        type="button"
                        onClick={() => setCustomBankColor(activeSoundBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-5 h-5 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {bankColors[activeSoundBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomBankColor(activeSoundBank, null)}
                      className="px-2 py-0.5 rounded bg-[#0D0E14] text-[10px] font-bold text-slate-300 hover:text-white shadow-sm"
                    >
                      {isAr ? 'افتراضي' : 'Reset'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {isStyleBankColorPickerOpen && (portraitSection === 'styles' || portraitSection === 'all') && (
              <div className="flex flex-wrap items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2.5 py-2">
                <span className="text-[11px] font-bold text-slate-200">
                  {isAr ? `لون بنك الإيقاعات B${activeStyleBank}:` : `Style Bank B${activeStyleBank} Color:`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = styleBankColors[activeStyleBank] === opt.id;
                    return (
                      <button
                        key={`p_sty_clr_${opt.id}`}
                        type="button"
                        onClick={() => setCustomStyleBankColor(activeStyleBank, opt.id)}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`w-5 h-5 rounded-full transition-transform ${opt.swatchClass} ${
                          isPicked ? 'scale-125 ring-2 ring-white' : 'opacity-80 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                  {styleBankColors[activeStyleBank] && (
                    <button
                      type="button"
                      onClick={() => setCustomStyleBankColor(activeStyleBank, null)}
                      className="px-2 py-0.5 rounded bg-[#0D0E14] text-[10px] font-bold text-slate-300 hover:text-white shadow-sm"
                    >
                      {isAr ? 'افتراضي' : 'Reset'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {/* Bank Switcher Bar(s) in Portrait Mode */}
            {portraitSection === 'sounds' && (
              <div dir="ltr" className="grid grid-cols-8 gap-1 touch-pan-y">
                {SOUND_BANK_NUMBERS.map((bankNum) => {
                  const isSelected = activeSoundBank === bankNum;
                  const customColor = bankColors[bankNum] ? BANK_COLOR_PALETTE[bankColors[bankNum]] : null;
                  return (
                    <button
                      key={`p_snd_bank_${bankNum}`}
                      type="button"
                      {...getPressProps(`p_snd_bank_${bankNum}`, () => jumpToSoundBank(bankNum))}
                      className={`relative py-1.5 rounded-lg font-mono font-black text-[11px] active-press touch-pan-y ${
                        customColor
                          ? isSelected
                            ? customColor.tabActive
                            : customColor.tabInactive
                          : isSelected
                          ? `${soundTheme.pillActive} font-black`
                          : 'hardware-keycap-dark text-slate-300 hover:text-[#BAE6FD]'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 end-0.5 w-1.5 h-1.5 rounded-full ${
                          isSelected
                            ? 'bg-emerald-400 shadow-[0_0_6px_#10B981]'
                            : 'bg-slate-600/40'
                        }`}
                      />
                      B{bankNum}
                    </button>
                  );
                })}
              </div>
            )}

            {portraitSection === 'styles' && (
              <div dir="ltr" className="grid grid-cols-8 gap-1 touch-pan-y">
                {STYLE_BANK_NUMBERS.map((bankNum) => {
                  const isSelected = activeStyleBank === bankNum;
                  const customStyleColor = styleBankColors[bankNum] ? BANK_COLOR_PALETTE[styleBankColors[bankNum]] : null;
                  return (
                    <button
                      key={`p_sty_bank_${bankNum}`}
                      type="button"
                      {...getPressProps(`p_sty_bank_${bankNum}`, () => jumpToStyleBank(bankNum))}
                      className={`relative py-1.5 rounded-lg font-mono font-black text-[11px] active-press touch-pan-y ${
                        customStyleColor
                          ? isSelected
                            ? customStyleColor.tabActive
                            : customStyleColor.tabInactive
                          : isSelected
                          ? `${styleTheme.pillActive} font-black`
                          : 'hardware-keycap-dark text-slate-300 hover:text-white'
                      }`}
                    >
                      <span
                        className={`absolute top-0.5 end-0.5 w-1.5 h-1.5 rounded-full ${
                          isSelected
                            ? 'bg-emerald-400 shadow-[0_0_6px_#10B981]'
                            : 'bg-slate-600/40'
                        }`}
                      />
                      B{bankNum}
                    </button>
                  );
                })}
              </div>
            )}

            {portraitSection === 'all' && (
              <div className="space-y-1.5 touch-pan-y">
                <div dir="ltr" className="oled-subpanel rounded-[12px] p-1.5 space-y-1">
                  <div className="flex items-center justify-between text-[9px] font-black px-0.5">
                    <span className={soundTheme.accentText}>SOUNDS BANKS (B1–B8)</span>
                    <span className="text-slate-400 font-mono">B{activeSoundBank}</span>
                  </div>
                  <div className="grid grid-cols-8 gap-1">
                    {SOUND_BANK_NUMBERS.map((b) => {
                      const customColor = bankColors[b] ? BANK_COLOR_PALETTE[bankColors[b]] : null;
                      const isSel = activeSoundBank === b;
                      return (
                        <button
                          key={`all_snd_b_${b}`}
                          type="button"
                          {...getPressProps(`all_snd_b_${b}`, () => jumpToSoundBank(b))}
                          className={`relative py-1 rounded font-mono font-black text-[9px] active-press touch-pan-y ${
                            customColor
                              ? isSel
                                ? customColor.tabActive
                                : customColor.tabInactive
                              : isSel
                              ? `${soundTheme.pillActive} font-black`
                              : 'hardware-keycap-dark text-slate-300'
                          }`}
                        >
                          <span
                            className={`absolute top-0.5 end-0.5 w-1 h-1 rounded-full ${
                              isSel ? 'bg-emerald-400 shadow-[0_0_5px_#10B981]' : 'bg-slate-600/40'
                            }`}
                          />
                          B{b}
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div dir="ltr" className="flex items-center gap-1 oled-subpanel rounded-[12px] p-1">
                  <span className={`text-[9px] font-black px-1 ${styleTheme.accentText}`}>STY</span>
                  <div className="grid grid-cols-8 gap-0.5 flex-1">
                    {STYLE_BANK_NUMBERS.map((b) => {
                      const customStyleColor = styleBankColors[b] ? BANK_COLOR_PALETTE[styleBankColors[b]] : null;
                      const isSel = activeStyleBank === b;
                      return (
                        <button
                          key={`all_sty_b_${b}`}
                          type="button"
                          {...getPressProps(`all_sty_b_${b}`, () => jumpToStyleBank(b))}
                          className={`relative py-0.5 rounded font-mono font-black text-[9px] active-press touch-pan-y ${
                            customStyleColor
                              ? isSel
                                ? customStyleColor.tabActive
                                : customStyleColor.tabInactive
                              : isSel
                              ? styleTheme.pillActive
                              : 'hardware-keycap-dark text-slate-300'
                          }`}
                        >
                          B{b}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {portraitSection === 'sounds' && render64SoundsScrollGrid('portrait')}
            {portraitSection === 'styles' && render64StylesScrollGrid('portrait')}
            {portraitSection === 'all' && (
              <div
                ref={soundScrollRef}
                className="overflow-y-auto touch-pan-y stage-smooth-surface h-[310px] sm:h-[360px] md:h-[400px] pr-0.5 space-y-3"
              >
                {SOUND_BANK_NUMBERS.map((bankNum) => {
                  const bankSounds = soundsPads.filter((p) => (p.page ?? 1) === bankNum);
                  return (
                    <div
                      key={`all_snd_sec_${bankNum}`}
                      ref={(el) => {
                        soundBankRefs.current[bankNum] = el;
                      }}
                      className="space-y-1"
                    >
                      <div className="flex items-center justify-between px-2 py-0.5 rounded-lg bg-[#0D0E14]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                        <span className={`font-mono font-black text-[10px] ${soundTheme.accentText}`}>
                          {isAr ? `أصوات · بنك ${bankNum}` : `SOUNDS · Bank ${bankNum}`}
                        </span>
                        <span className="font-mono text-[9px] text-slate-400">B{bankNum}</span>
                      </div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 touch-pan-y">
                        {bankSounds.map((pad, idx) => {
                          const tierIdx = bankNum === 1 ? idx : 99 + idx;
                          const isLocked = !isSoundIndexUnlocked(tierIdx, isPro);
                          const isCurrent = activeSoundId === pad.id;
                          const txtColor = getPadTextColor(pad, isCurrent);
                          const ptrKey = `p_all_${pad.id}`;
                          return (
                            <button
                              key={pad.id}
                              {...getPressProps(ptrKey, () => handlePadClick(pad), {
                                onLongPress: !isEditMode ? () => triggerPadLongPressEdit(pad) : undefined,
                              })}
                              onContextMenu={(e) => e.preventDefault()}
                              className={`relative ${portraitBtnSize} rounded-[12px] flex flex-col justify-center items-center text-center px-1.5 active-press touch-pan-y ${getPadButtonClasses(pad, isCurrent)} ${isLocked ? 'opacity-75' : ''}`}
                            >
                              <span
                                className={`absolute top-1.5 start-1.5 w-2 h-2 rounded-full ${
                                  isCurrent ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-[#07090E]/55'
                                }`}
                              />
                              {isLocked && (
                                <span className="absolute top-1 end-1 inline-flex items-center gap-0.5 px-1 py-0.2 rounded bg-[#050507]/90 text-[#BAE6FD] text-[8px] font-black shadow-sm">
                                  <Lock className="w-2 h-2" />
                                  PRO
                                </span>
                              )}
                              {!isLocked && (pad.octave ?? 0) !== 0 && (
                                <span className="absolute top-1 end-1.5 px-1 rounded bg-[#050507]/85 text-[#BAE6FD] font-mono text-[8px] font-black shadow-sm">
                                  {(pad.octave ?? 0) > 0 ? `+${pad.octave}` : pad.octave}
                                </span>
                              )}
                              <span className={`font-bold ${btnFonts.title} tracking-wide truncate w-full text-center leading-tight ${txtColor}`}>
                                {pad.name}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}

                <div ref={styleScrollRef} className="space-y-3 pt-1">
                  {STYLE_BANK_NUMBERS.map((bankNum) => {
                    const bankStyles = stylesPads.filter((p) => (p.page ?? 1) === bankNum);
                    return (
                      <div
                        key={`all_sty_sec_${bankNum}`}
                        ref={(el) => {
                          styleBankRefs.current[bankNum] = el;
                        }}
                        className="space-y-1"
                      >
                        <div className="flex items-center justify-between px-2 py-0.5 rounded-lg bg-[#0D0E14]/90 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
                          <span className={`font-mono font-black text-[10px] ${styleTheme.accentText}`}>
                            {isAr ? `إيقاعات · بنك ${bankNum}` : `STYLES · Bank ${bankNum}`}
                          </span>
                          <span className="font-mono text-[9px] text-slate-400">B{bankNum}</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 touch-pan-y">
                          {bankStyles.map((pad) => {
                            const isCurrent = activeStyleId === pad.id;
                            const txtColor = getPadTextColor(pad, isCurrent);
                            const ptrKey = `p_all_${pad.id}`;
                            return (
                              <button
                                key={pad.id}
                                {...getPressProps(ptrKey, () => handlePadClick(pad), {
                                  onLongPress: !isEditMode ? () => triggerPadLongPressEdit(pad) : undefined,
                                })}
                                onContextMenu={(e) => e.preventDefault()}
                                className={`relative ${portraitBtnSize} rounded-[12px] flex flex-col justify-center items-center text-center px-1.5 active-press touch-pan-y ${getPadButtonClasses(pad, isCurrent)}`}
                              >
                                <span
                                  className={`absolute top-1.5 start-1.5 w-2 h-2 rounded-full ${
                                    isCurrent ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-[#07090E]/55'
                                  }`}
                                />
                                <span className={`font-bold ${btnFonts.title} tracking-wide truncate w-full text-center leading-tight ${txtColor}`}>
                                  {pad.name}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

          </div>

          {/* Real Blue/Black Scale Box & Presets in Vertical Mode (Always Pinned & Visible across Sounds / Styles / All-in-One) */}
          <div className="sticky bottom-1 z-30 bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md luxury-active-panel-blue rounded-[14px] p-2.5 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs pb-1">
              <span className={`font-black ${theme.accentText} text-xs sm:text-sm truncate`}>
                {getActiveMaqamLabel(activeTunedNotes, isAr)}
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => sendScaleAndToast(tunings, isAr ? 'تم إرسال التشريق للكورج' : 'SysEx Sent')}
                  className="px-2 py-1 rounded-lg bg-[#0284C7]/25 hover:bg-[#0284C7]/45 text-[#7DD3FC] text-[11px] font-bold flex items-center gap-1 active:scale-95 shadow-sm"
                >
                  <Send className="w-3 h-3" />
                  <span>{isAr ? 'إرسال' : 'Send'}</span>
                </button>
                <button
                  onClick={resetTashreeq}
                  className="px-2 py-1 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-rose-200 text-[11px] font-bold flex items-center gap-1 active:scale-95 shadow-sm"
                  title={isAr ? 'تصفير التشريق' : 'Reset'}
                >
                  <RotateCcw className="w-3 h-3" />
                </button>
              </div>
            </div>

            {isSysExBlocked && (
              <div className="bg-red-950/60 shadow-[inset_0_1px_0_rgba(248,113,113,0.2)] rounded-lg px-2.5 py-1.5 text-[10px] text-red-100 leading-relaxed space-y-1">
                <div>
                  {isAr
                    ? 'صلاحية SysEx محجوبة في المتصفح. افتح التطبيق مباشرة في متصفح يدعم Web MIDI واسمح بالتحكم في أجهزة MIDI.'
                    : 'Browser blocked SysEx permission. Open the standalone URL in a Web MIDI browser and allow MIDI control.'}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    onClick={async () => {
                      const res = await midiEngine.initialize();
                      setIsSysExBlocked(midiEngine.hasConnectedOutput() && !res.sysex);
                      sendScaleAndToast(tunings, isAr ? 'تم تفعيل SysEx وإرسال التشريق!' : 'SysEx enabled & sent!');
                    }}
                    className="px-2 py-1 rounded bg-[#38BDF8] text-[#0B0D12] font-bold text-[10px]"
                  >
                    {isAr ? 'طلب صلاحية SysEx الآن' : 'Request SysEx Now'}
                  </button>
                  <button
                    onClick={() => {
                      navigator.clipboard?.writeText(window.location.href).catch(() => {});
                      showToast(isAr ? 'تم نسخ الرابط' : 'URL copied');
                    }}
                    className="px-2 py-1 rounded bg-[#0D0E14] text-[#BAE6FD] shadow-sm font-bold text-[10px]"
                  >
                    {isAr ? 'نسخ الرابط' : 'Copy URL'}
                  </button>
                </div>
              </div>
            )}

            {/* Vertical Mode Blue & Black Scale Box */}
            {renderBlueBlackScaleKeys('h-28 sm:h-32', 'h-16 sm:h-20')}

            {/* Combos */}
            <div dir="ltr" className="grid grid-cols-5 gap-1 touch-pan-y">
              {[
                { id: 'do_fa', label: 'DO#+FA#', notes: ['C#', 'F#'] as NoteName[] },
                { id: 'mi_la', label: 'MI+LA', notes: ['E', 'A'] as NoteName[] },
                { id: 'si_mi', label: 'SI+MI', notes: ['B', 'E'] as NoteName[] },
                { id: 're_la', label: 'RE+LA', notes: ['D', 'A'] as NoteName[] },
                { id: 'si_fa', label: 'SI+FA#', notes: ['B', 'F#'] as NoteName[] },
              ].map((c, idx) => {
                const isLocked = !isPro && idx >= 2;
                const isComboActive = c.notes.every(n => tunings[n]?.isQuarterTone) && activeTunedNotes.length === c.notes.length;
                const ptrKey = `p_combo_${c.id}`;
                return (
                  <button
                    key={c.id}
                    {...getPressProps(ptrKey, () => {
                      if (isLocked) {
                        onRequirePro(c.label);
                        return;
                      }
                      applyCombo(c.notes, c.label);
                    })}
                    className={`py-1 rounded-lg font-mono font-black text-[10px] sm:text-[11px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                      isLocked
                        ? 'bg-[#050507] text-neutral-500 opacity-75'
                        : isComboActive
                        ? theme.pillActive
                        : 'bg-[#0C0D12] hover:bg-[#141418] text-slate-200'
                    }`}
                  >
                    {isLocked && <Lock className="w-2.5 h-2.5 text-[#38BDF8] shrink-0" />}
                    <span>{c.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Quick Memory Slots P0 - P7 + SAVE */}
            <div dir="ltr" className="flex items-center gap-1 touch-pan-y">
              <div className="grid grid-cols-8 gap-1 flex-1">
                {['P0', 'P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'].map((p) => {
                  const isLocked = !canUseProFeature('preset_slots', isPro);
                  const ptrKey = `p_mem_${p}`;
                  return (
                    <button
                      key={p}
                      {...getPressProps(ptrKey, () => recallMemorySlot(p))}
                      className={`py-1 rounded font-mono font-bold text-[10px] flex items-center justify-center gap-0.5 active-press touch-pan-y shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_2px_6px_rgba(0,0,0,0.65)] ${
                        isLocked
                          ? 'bg-[#050507] text-neutral-500'
                          : activeMemorySlot === p
                          ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                          : 'bg-[#0C0D12] text-slate-300'
                      }`}
                    >
                      <span>{p}</span>
                      {isLocked && <Lock className="w-2 h-2 text-[#38BDF8]" />}
                    </button>
                  );
                })}
              </div>
              <button
                {...getPressProps('p_save_mem', saveMemorySlot)}
                className="px-2.5 py-1 rounded bg-[#0C0D12] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] text-[#BAE6FD] font-mono font-bold text-[10px] flex items-center gap-1 shrink-0 touch-pan-y"
              >
                {isPro ? <Save className="w-3 h-3" /> : <Lock className="w-3 h-3 text-[#38BDF8]" />}
                <span>SAVE</span>
              </button>
            </div>

          </div>

        </div>
      )}

      {/* Organ Multi-Pads Strip (PAD 1..4 + STOP) */}
      <div className="bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_28px_rgba(0,0,0,0.82)] rounded-[14px] px-2.5 py-2 flex flex-wrap sm:flex-nowrap items-center gap-2 touch-pan-y">
        <span className={`text-[10px] font-mono font-black ${theme.accentText} uppercase tracking-wider shrink-0`}>
          {isAr ? 'MULTI PADS' : 'MULTI PADS'}
        </span>

        <div dir="ltr" className="grid grid-cols-5 gap-1.5 flex-1 w-full touch-pan-y">
          {organMultiPads.map((mp) => {
            const isLit = activeMultiPadIds.includes(mp.id);
            const ptrKey = `mp_${mp.id}`;
            return (
              <div key={mp.id} className="relative flex items-stretch">
                <button
                  type="button"
                  data-no-taptic="true"
                  {...getPressProps(ptrKey, () => handleTriggerOrganMultiPad(mp))}
                  className={`relative w-full min-h-[42px] rounded-lg px-2 py-1.5 flex items-center justify-center text-center active-press touch-pan-y ${
                    isLit
                      ? 'hardware-keycap-gold-active text-[#070B14]'
                      : 'crystal-sapphire-jewel text-white'
                  }`}
                >
                  <span
                    className={`absolute top-1.5 start-1.5 w-1.5 h-1.5 rounded-full ${
                      isLit ? 'bg-emerald-400 shadow-[0_0_6px_#34D399]' : 'bg-white/30'
                    }`}
                  />
                  <span className="font-black text-xs sm:text-sm truncate px-2">
                    {mp.name}
                  </span>
                </button>
                <button
                  type="button"
                  {...getPressProps(`mp_edit_${mp.id}`, () => setEditingMultiPad({ ...mp }), {
                    stopPropagation: true,
                  })}
                  title={isAr ? `تعديل ${mp.name}` : `Edit ${mp.name}`}
                  className={`absolute top-1 end-1 p-0.5 rounded bg-[#050507]/85 shadow-sm active-press touch-pan-y ${
                    isLit ? 'text-[#BAE6FD]' : 'text-slate-300'
                  }`}
                >
                  <Edit3 className="w-2.5 h-2.5" />
                </button>
              </div>
            );
          })}

          <button
            type="button"
            {...getPressProps('mp_stop', handleStopOrganMultiPads)}
            className="min-h-[42px] rounded-lg px-2 py-1.5 crystal-ruby-jewel text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1 active-press touch-pan-y"
          >
            <Square className="w-3 h-3 fill-current" />
            <span>STOP</span>
          </button>
        </div>
      </div>

      {/* Bottom Pitch Ribbon & Modulation Ribbon (بيتش روبن) */}
      <PitchRibbon channel={channels.upper1} lang={lang} compact />

      {/* Custom Button Editor Modal */}
      {editingPad && (() => {
        const bankNum = clampBankNumber(editingPad.bankNumber ?? editingPad.lsb, 0);
        const perfNum = clampPerfNumber(
          editingPad.performanceNumber ?? (typeof editingPad.pc === 'number' ? editingPad.pc + 1 : 1),
          1
        );
        const currentOctave = clampOctave(editingPad.octave);
        const currentPerfCh = 16;

        const updatePerformanceFields = (nextBank: number, nextPerf: number) => {
          const b = clampBankNumber(nextBank, 0);
          const p = clampPerfNumber(nextPerf, 1);
          setEditingPad({
            ...editingPad,
            channel: 16,
            msb: 1,
            lsb: b,
            pc: p - 1,
            bankNumber: b,
            performanceNumber: p,
          });
        };

        return (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-2.5 sm:p-4">
          <div className="oled-metal-panel rounded-2xl p-4 sm:p-5 max-w-xl w-full max-h-[92vh] overflow-y-auto touch-pan-y shadow-[0_24px_60px_rgba(0,0,0,0.96)] space-y-3.5">

            <div className="flex items-center justify-between pb-2">
              <h3 className="font-bold text-[#F0F6FC] text-base flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#38BDF8]" />
                <span>
                  {editingPad.type === 'sound'
                    ? (isAr ? `تعديل الصوت (Performance · Ch ${currentPerfCh})` : `Edit Sound Performance (Ch ${currentPerfCh})`)
                    : (isAr ? 'تعديل زر الإيقاع' : 'Edit STYLE Button')}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingPad(null)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {editingPad.type === 'sound'
                    ? (isAr ? 'اسم الصوت / البيرفورمانس:' : 'Button / Performance Name:')
                    : (isAr ? 'الاسم المعروض على الزر:' : 'Button Name:')}
                </label>
                <input
                  type="text"
                  value={editingPad.name}
                  onChange={(e) => setEditingPad({ ...editingPad, name: e.target.value })}
                  placeholder={editingPad.type === 'sound' ? 'Strings, Oud, Mjwez...' : 'Saidi, Maqsoum, Malfuf...'}
                  className="w-full bg-[#050507] text-[#F0F6FC] font-bold p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                />
              </div>

              {editingPad.type === 'sound' ? (
                <div className="space-y-3 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3.5">
                  <div>
                    <label className="text-neutral-300 font-bold block mb-1.5">
                      {isAr ? 'رقم البنك (0 – 15):' : 'Bank Number (0 – 15):'}
                    </label>
                    <div dir="ltr" className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum - 1, perfNum)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={0}
                        max={15}
                        value={bankNum}
                        onChange={(e) => updatePerformanceFields(clampBankNumber(e.target.value, 0), perfNum)}
                        className="flex-1 h-11 bg-[#0D0E14] text-[#38BDF8] font-mono font-black text-base text-center rounded-xl shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                      />
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum + 1, perfNum)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-neutral-300 font-bold">
                        {isAr ? 'رقم البيرفورمانس (1 – 32):' : 'Performance Number (1 – 32):'}
                      </label>
                      <span dir="ltr" className="font-mono text-[11px] font-bold text-slate-400">
                        {keyboardMode === 'kronos'
                          ? `Kronos Ch 1 · PC ${perfNum - 1}`
                          : `Ch ${currentPerfCh} · PC ${perfNum - 1}`}
                      </span>
                    </div>
                    <div dir="ltr" className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum, perfNum - 1)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        −
                      </button>
                      <input
                        type="number"
                        min={1}
                        max={32}
                        value={perfNum}
                        onChange={(e) => updatePerformanceFields(bankNum, clampPerfNumber(e.target.value, 1))}
                        className="flex-1 h-11 bg-[#0D0E14] text-[#BAE6FD] font-mono font-black text-base text-center rounded-xl shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                      />
                      <button
                        type="button"
                        onClick={() => updatePerformanceFields(bankNum, perfNum + 1)}
                        className="min-w-[44px] h-11 rounded-xl bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-xl flex items-center justify-center active:scale-95 shadow-sm"
                      >
                        +
                      </button>
                    </div>
                  </div>

                  {/* Per-Sound Octave (-2 / -1 / 0 / +1 / +2) + Performance Channel */}
                  <div className="pt-2 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-neutral-200 font-bold">
                        {isAr ? 'أوكتاف الصوت (Octave):' : 'Sound Octave (RPN Coarse):'}
                      </label>
                      <span dir="ltr" className="font-mono text-[11px] font-black text-[#BAE6FD]">
                        {currentOctave === 0 ? '0 (Normal)' : currentOctave > 0 ? `+${currentOctave} Oct` : `${currentOctave} Oct`}
                      </span>
                    </div>
                    <div dir="ltr" className="grid grid-cols-5 gap-1.5">
                      {([-2, -1, 0, 1, 2] as const).map((octVal) => {
                        const picked = currentOctave === octVal;
                        return (
                          <button
                            key={octVal}
                            type="button"
                            onClick={() => setEditingPad({ ...editingPad, octave: octVal })}
                            className={`h-10 rounded-xl font-mono font-black text-xs active:scale-95 ${
                              picked
                                ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            {octVal > 0 ? `+${octVal}` : octVal}
                          </button>
                        );
                      })}
                    </div>

                    {activeBrand !== 'yamaha' && keyboardMode !== 'kronos' && (
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <label className="text-neutral-300 font-bold">
                          {isAr ? 'قناة استدعاء الـ Performance:' : 'Performance Control Channel:'}
                        </label>
                        <span
                          dir="ltr"
                          className="bg-[#0D0E14] text-[#38BDF8] font-mono font-black text-xs px-2.5 py-1.5 rounded-lg shadow-sm"
                        >
                          Ch 16 (Control · Full Performance)
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Per-Bank Custom Color Picker inside Edit Modal */}
                  <div className="pt-2 space-y-2">
                    <div className="flex items-center justify-between">
                      <label className="text-neutral-200 font-bold flex items-center gap-1.5">
                        <Palette className="w-3.5 h-3.5 text-[#38BDF8]" />
                        <span>
                          {isAr
                            ? `لون البنك B${editingPad.page ?? 1} (تلوين التبويب والأزرار):`
                            : `Bank B${editingPad.page ?? 1} Color (Tab & Pads):`}
                        </span>
                      </label>
                      {bankColors[editingPad.page ?? 1] && (
                        <button
                          type="button"
                          onClick={() => setCustomBankColor(editingPad.page ?? 1, null)}
                          className="text-[10px] font-bold text-slate-400 hover:text-white underline"
                        >
                          {isAr ? 'استعادة الافتراضي' : 'Reset Default'}
                        </button>
                      )}
                    </div>
                    <div className="grid grid-cols-4 gap-1.5">
                      {BANK_COLOR_OPTIONS.map((opt) => {
                        const targetBankPage = editingPad.page ?? 1;
                        const isPicked = bankColors[targetBankPage] === opt.id;
                        return (
                          <button
                            key={`modal_clr_${opt.id}`}
                            type="button"
                            onClick={() => setCustomBankColor(targetBankPage, opt.id)}
                            className={`px-2 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1.5 transition-all ${
                              isPicked
                                ? 'bg-white/15 text-white ring-1 ring-white/70'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            <span className={`w-3 h-3 rounded-full shrink-0 ${opt.swatchClass}`} />
                            <span className="truncate">{isAr ? opt.labelAr : opt.labelEn}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                (() => {
                  const styleMode: 'pc_only' | 'bank_pc' =
                    editingPad.messageType === 'pc_only' ? 'pc_only' : 'bank_pc';
                  const safeMsb = clampMidi(editingPad.msb, 0);
                  const safeLsb = clampMidi(editingPad.lsb, 0);
                  const safePc = clampMidi(editingPad.pc, 0);

                  const isUserStyleBank =
                    safeMsb === 0 &&
                    ((safeLsb >= 15 && safeLsb <= 21) ||
                      safeLsb === 24 ||
                      safeLsb === 25 ||
                      safeLsb === 26 ||
                      safeLsb === 27 ||
                      safeLsb === 28 ||
                      safeLsb === 29);

                  const userBankOptions = [
                    { id: 'user1', lsb: 27, labelAr: 'User 1 (يوزر 1 · LSB 27)', labelEn: 'User 1 (LSB 27)' },
                    { id: 'user2', lsb: 26, labelAr: 'User 2 (يوزر 2 · LSB 26)', labelEn: 'User 2 (LSB 26)' },
                    { id: 'user3', lsb: 29, labelAr: 'User 3 (يوزر 3 · LSB 29)', labelEn: 'User 3 (LSB 29)' },
                    { id: 'fav1', lsb: 15, labelAr: 'Favorite 1 (LSB 15)', labelEn: 'Favorite 1 (LSB 15)' },
                    { id: 'fav2', lsb: 16, labelAr: 'Favorite 2 (LSB 16)', labelEn: 'Favorite 2 (LSB 16)' },
                    { id: 'fav3', lsb: 17, labelAr: 'Favorite 3 (LSB 17)', labelEn: 'Favorite 3 (LSB 17)' },
                    { id: 'fav4', lsb: 18, labelAr: 'Favorite 4 (LSB 18)', labelEn: 'Favorite 4 (LSB 18)' },
                    { id: 'fav5', lsb: 19, labelAr: 'Favorite 5 (LSB 19)', labelEn: 'Favorite 5 (LSB 19)' },
                    { id: 'fav6', lsb: 20, labelAr: 'Favorite 6 (LSB 20)', labelEn: 'Favorite 6 (LSB 20)' },
                    { id: 'fav7', lsb: 21, labelAr: 'Favorite 7 (LSB 21)', labelEn: 'Favorite 7 (LSB 21)' },
                    { id: 'fav8', lsb: 28, labelAr: 'Favorite 8 (LSB 28)', labelEn: 'Favorite 8 (LSB 28)' },
                    { id: 'fav9', lsb: 24, labelAr: 'Favorite 9 (LSB 24)', labelEn: 'Favorite 9 (LSB 24)' },
                    { id: 'fav10', lsb: 25, labelAr: 'Favorite 10 (LSB 25)', labelEn: 'Favorite 10 (LSB 25)' },
                  ];

                  return (
                    <div className="space-y-3 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3">

                      {/* Two Crystal-Clear Style Modes */}
                      <div className="space-y-1.5">
                        <label className="text-neutral-300 font-bold block text-[11px]">
                          {isAr ? 'طريقة استدعاء الإيقاع (Ch 16 Control):' : 'Style Selection Mode (Ch 16 Control):'}
                        </label>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              setEditingPad({
                                ...editingPad,
                                messageType: 'pc_only',
                              })
                            }
                            className={`p-2.5 rounded-lg text-start transition-all ${
                              styleMode === 'pc_only'
                                ? 'bg-[#38BDF8]/15 text-[#BAE6FD] ring-1 ring-[#38BDF8]/65 shadow-sm'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-black text-xs">
                                {isAr ? 'رقم واحد مباشر' : 'Single Number Only'}
                              </span>
                              <span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shadow-[inset_0_0_0_2px_currentColor] ${
                                styleMode === 'pc_only' ? 'text-[#38BDF8]' : 'text-slate-500'
                              }`}>
                                {styleMode === 'pc_only' && <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />}
                              </span>
                            </div>
                            <div className="text-[10px] opacity-80 mt-0.5">
                              {isAr ? 'يرسل [0xCF, PC] فقط بدون تغيير البنك' : 'Sends ONLY [0xCF, PC] (same active bank)'}
                            </div>
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              setEditingPad({
                                ...editingPad,
                                messageType: 'bank_pc',
                                msb: 0,
                              })
                            }
                            className={`p-2.5 rounded-lg text-start transition-all ${
                              styleMode === 'bank_pc'
                                ? 'bg-[#38BDF8]/15 text-[#38BDF8] ring-1 ring-[#38BDF8]/65 shadow-sm'
                                : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-1">
                              <span className="font-black text-xs">
                                {isAr ? 'مسجل في اليوزر أو الشركة' : 'Factory / User Bank + Number'}
                              </span>
                              <span className={`w-3.5 h-3.5 rounded-full flex items-center justify-center shadow-[inset_0_0_0_2px_currentColor] ${
                                styleMode === 'bank_pc' ? 'text-[#38BDF8]' : 'text-slate-500'
                              }`}>
                                {styleMode === 'bank_pc' && <span className="w-1.5 h-1.5 rounded-full bg-[#38BDF8]" />}
                              </span>
                            </div>
                            <div className="text-[10px] opacity-80 mt-0.5">
                              {isAr ? 'بنوك الشركة أو اليوزر + رقم الإيقاع' : 'Factory or User 1–3 / Favorite + PC'}
                            </div>
                          </button>
                        </div>
                      </div>

                      {styleMode === 'pc_only' ? (
                        <div className="space-y-2.5 bg-[#0A0B10] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg p-3">
                          <div>
                            <label className="text-neutral-300 font-bold block mb-1">
                              {isAr ? 'رقم الإيقاع المباشر (PC: 0–127):' : 'Direct Rhythm Number (PC: 0–127):'}
                            </label>
                            <input
                              type="number"
                              min={0}
                              max={127}
                              value={editingPad.pc}
                              onChange={(e) =>
                                setEditingPad({
                                  ...editingPad,
                                  messageType: 'pc_only',
                                  pc: clampMidi(e.target.value, 0),
                                })
                              }
                              className="w-full bg-[#050507] text-[#BAE6FD] font-mono font-black text-base p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                            />
                          </div>
                          <div dir="ltr" className="bg-[#050507] rounded-lg px-2.5 py-2 font-mono text-[10px] flex items-center justify-between">
                            <span className="text-neutral-400">Ch 16 MIDI Out:</span>
                            <span className="text-[#BAE6FD] font-bold">[0xCF, {safePc}]</span>
                          </div>
                        </div>
                      ) : (
                        <div className="space-y-2.5 bg-[#0A0B10] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg p-3">
                          {/* Clean Radio Toggle: Factory vs User / Favorite */}
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                setEditingPad({
                                  ...editingPad,
                                  messageType: 'bank_pc',
                                  msb: 0,
                                  lsb: isUserStyleBank || safeLsb > 14 ? 0 : safeLsb,
                                })
                              }
                              className={`py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                !isUserStyleBank
                                  ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                                  : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                              }`}
                            >
                              <span>{isAr ? 'بنوك الشركة (Factory)' : 'Factory Banks'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() =>
                                setEditingPad({
                                  ...editingPad,
                                  messageType: 'bank_pc',
                                  msb: 0,
                                  lsb: isUserStyleBank ? safeLsb : 27,
                                })
                              }
                              className={`py-2 px-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                                isUserStyleBank
                                  ? 'bg-[#38BDF8] text-[#0B0D12] font-black shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                                  : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                              }`}
                            >
                              <span>{isAr ? 'بنوك اليوزر (User / Fav)' : 'User / Favorite Banks'}</span>
                            </button>
                          </div>

                          {!isUserStyleBank ? (
                            <div>
                              <label className="text-neutral-300 text-[11px] font-bold block mb-1">
                                {isAr ? 'اختر بنك الشركة (Factory Styles LSB 0–14):' : 'Select Factory Bank (LSB 0–14):'}
                              </label>
                              <select
                                value={safeLsb <= 14 ? safeLsb : 0}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    msb: 0,
                                    lsb: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#38BDF8] font-mono font-bold text-xs p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                              >
                                {Array.from({ length: 15 }).map((_, idx) => (
                                  <option key={idx} value={idx}>
                                    {isAr ? `Factory ${idx + 1} (مصنع · LSB ${idx})` : `Factory ${idx + 1} (LSB ${idx})`}
                                  </option>
                                ))}
                              </select>
                            </div>
                          ) : (
                            <div>
                              <label className="text-neutral-300 text-[11px] font-bold block mb-1">
                                {isAr ? 'اختر بنك اليوزر أو المفضلة (User / Favorite):' : 'Select User / Favorite Bank:'}
                              </label>
                              <select
                                value={safeLsb}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    msb: 0,
                                    lsb: clampMidi(e.target.value, 27),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#BAE6FD] font-mono font-bold text-xs p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                              >
                                {userBankOptions.map((opt) => (
                                  <option key={opt.id} value={opt.lsb}>
                                    {isAr ? opt.labelAr : opt.labelEn}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          <div className="grid grid-cols-3 gap-2">
                            <div>
                              <label className="text-neutral-400 block mb-1 font-mono text-[10px]">MSB (CC#0)</label>
                              <input
                                type="number"
                                min={0}
                                max={127}
                                value={editingPad.msb}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    msb: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-slate-300 font-mono font-bold p-2 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="text-neutral-400 block mb-1 font-mono text-[10px]">LSB (CC#32)</label>
                              <input
                                type="number"
                                min={0}
                                max={127}
                                value={editingPad.lsb}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    lsb: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#38BDF8] font-mono font-bold p-2 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="text-neutral-400 block mb-1 font-mono text-[10px]">
                                {isAr ? 'الرقم (PC 0–127)' : 'Number (PC)'}
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={127}
                                value={editingPad.pc}
                                onChange={(e) =>
                                  setEditingPad({
                                    ...editingPad,
                                    messageType: 'bank_pc',
                                    pc: clampMidi(e.target.value, 0),
                                  })
                                }
                                className="w-full bg-[#050507] text-[#BAE6FD] font-mono font-bold p-2 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none"
                              />
                            </div>
                          </div>

                          <div dir="ltr" className="bg-[#050507] rounded-lg px-2.5 py-2 font-mono text-[10px] flex items-center justify-between">
                            <span className="text-neutral-400">Ch 16 MIDI Out:</span>
                            <span className="text-[#38BDF8] font-bold">
                              [0xBF, 0, {safeMsb}] → [0xBF, 32, {safeLsb}] → [0xCF, {safePc}]
                            </span>
                          </div>
                        </div>
                      )}

                      {/* Per-Style Bank Custom Color Picker inside Edit Modal */}
                      <div className="pt-2 space-y-2">
                        <div className="flex items-center justify-between">
                          <label className="text-neutral-200 font-bold flex items-center gap-1.5">
                            <Palette className="w-3.5 h-3.5 text-[#38BDF8]" />
                            <span>
                              {isAr
                                ? `لون بنك الإيقاع B${editingPad.page ?? 1} (تلوين التبويب والأزرار):`
                                : `Style Bank B${editingPad.page ?? 1} Color (Tab & Pads):`}
                            </span>
                          </label>
                          {styleBankColors[editingPad.page ?? 1] && (
                            <button
                              type="button"
                              onClick={() => setCustomStyleBankColor(editingPad.page ?? 1, null)}
                              className="text-[10px] font-bold text-slate-400 hover:text-white underline"
                            >
                              {isAr ? 'استعادة الافتراضي' : 'Reset Default'}
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-4 gap-1.5">
                          {BANK_COLOR_OPTIONS.map((opt) => {
                            const targetBankPage = editingPad.page ?? 1;
                            const isPicked = styleBankColors[targetBankPage] === opt.id;
                            return (
                              <button
                                key={`modal_sty_clr_${opt.id}`}
                                type="button"
                                onClick={() => setCustomStyleBankColor(targetBankPage, opt.id)}
                                className={`px-2 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1.5 transition-all ${
                                  isPicked
                                    ? 'bg-white/15 text-white ring-1 ring-white/70'
                                    : 'bg-[#0D0E14] text-slate-300 hover:bg-[#161822]'
                                }`}
                              >
                                <span className={`w-3 h-3 rounded-full shrink-0 ${opt.swatchClass}`} />
                                <span className="truncate">{isAr ? opt.labelAr : opt.labelEn}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })()
              )}

              {/* Individual Pad Color Picker (8 Ready Colors for THIS Pad Only — Sound & Style) */}
              <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="text-neutral-200 font-bold flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>
                      {isAr
                        ? 'تلوين هذا الزر فقط (8 ألوان جاهزة):'
                        : 'This Pad Color Only (8 Presets):'}
                    </span>
                  </label>
                  {editingPad.individualColor && (
                    <button
                      type="button"
                      onClick={() => setEditingPad({ ...editingPad, individualColor: undefined })}
                      className="text-[10px] font-bold text-slate-400 hover:text-white underline"
                    >
                      {isAr ? 'استعادة الافتراضي' : 'Reset'}
                    </button>
                  )}
                </div>
                <div className="grid grid-cols-4 gap-1.5">
                  {BANK_COLOR_OPTIONS.map((opt) => {
                    const isPicked = editingPad.individualColor === opt.id;
                    return (
                      <button
                        key={`indiv_clr_${opt.id}`}
                        type="button"
                        onClick={() => setEditingPad({ ...editingPad, individualColor: opt.id })}
                        title={isAr ? opt.labelAr : opt.labelEn}
                        className={`px-2 py-1.5 rounded-lg text-[10px] font-bold flex items-center gap-1.5 active-press transition-all ${
                          isPicked
                            ? `${opt.padActive} ${opt.padTextActive} ring-2 ring-white`
                            : 'bg-[#0D0E14] text-slate-200 hover:bg-[#161822]'
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded-full shrink-0 ${opt.swatchClass}`} />
                        <span className="truncate">{isAr ? opt.labelAr : opt.labelEn}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3">
              <button
                type="button"
                onClick={() => setEditingPad(null)}
                className="px-3 py-2 text-xs font-medium text-neutral-400 hover:text-white bg-[#0D0E14] rounded-lg shadow-sm"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    editingPad.type === 'sound'
                      ? sendSoundPadToKorg(normalizeSoundPad(editingPad))
                      : sendStylePadToKorg(normalizeStylePad(editingPad), false)
                  }
                  className="px-3 py-2 text-xs font-bold text-[#BAE6FD] bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] rounded-lg flex items-center gap-1"
                >
                  <Send className="w-3 h-3" />
                  <span>{isAr ? 'اختبار للأورج' : 'Test'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleSaveEdit(editingPad)}
                  className="px-4 py-2 text-xs font-bold text-[#0B0D12] bg-[#38BDF8] hover:bg-sky-300 rounded-lg"
                >
                  {isAr ? 'حفظ التعديل' : 'Save'}
                </button>
              </div>
            </div>

          </div>
        </div>
        );
      })()}

      {/* Organ Multi-Pad Edit Modal */}
      {editingMultiPad && (
        <div className="fixed inset-0 z-50 bg-black/85 flex items-center justify-center p-2.5 sm:p-4">
          <div className="oled-metal-panel rounded-2xl p-4 sm:p-5 max-w-md w-full shadow-[0_24px_60px_rgba(0,0,0,0.96)] space-y-3.5 text-xs">
            <div className="flex items-center justify-between pb-2">
              <h3 className="font-bold text-[#F0F6FC] text-base flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#38BDF8]" />
                <span>
                  {isAr ? `تعديل Multi-Pad ${editingMultiPad.id}` : `Edit Multi-Pad ${editingMultiPad.id}`}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingMultiPad(null)}
                className="text-neutral-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'اسم الباد:' : 'Pad Name:'}
                </label>
                <input
                  type="text"
                  value={editingMultiPad.name}
                  onChange={(e) => setEditingMultiPad({ ...editingMultiPad, name: e.target.value })}
                  placeholder={`PAD ${editingMultiPad.id}`}
                  className="w-full bg-[#050507] text-[#F0F6FC] font-bold p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                />
              </div>

              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'نوع الأمر (KORG / YAMAHA):' : 'Command Mode:'}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingMultiPad({ ...editingMultiPad, mode: 'note' })}
                    className={`py-2 px-3 rounded-lg font-bold active-press ${
                      editingMultiPad.mode === 'note'
                        ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                        : 'bg-[#0D0E14] text-slate-300'
                    }`}
                  >
                    {isAr ? 'نوتة (Note On/Off)' : 'Note On / Off'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingMultiPad({ ...editingMultiPad, mode: 'pc' })}
                    className={`py-2 px-3 rounded-lg font-bold active-press ${
                      editingMultiPad.mode === 'pc'
                        ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_12px_rgba(56,189,248,0.45)]'
                        : 'bg-[#0D0E14] text-slate-300'
                    }`}
                  >
                    Program Change (PC)
                  </button>
                </div>
              </div>

              {editingMultiPad.mode === 'note' ? (
                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    {isAr ? 'رقم النوتة (Note 0–127):' : 'MIDI Note Number (0–127):'}
                  </label>
                  <div dir="ltr" className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMultiPad({
                          ...editingMultiPad,
                          note: clampMidi(editingMultiPad.note - 1, 36),
                        })
                      }
                      className="min-w-[44px] h-10 rounded-lg bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-lg active-press shadow-sm"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={editingMultiPad.note}
                      onChange={(e) =>
                        setEditingMultiPad({
                          ...editingMultiPad,
                          note: clampMidi(e.target.value, 36),
                        })
                      }
                      className="flex-1 h-10 bg-[#050507] text-[#38BDF8] font-mono font-black text-center rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMultiPad({
                          ...editingMultiPad,
                          note: clampMidi(editingMultiPad.note + 1, 36),
                        })
                      }
                      className="min-w-[44px] h-10 rounded-lg bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-lg active-press shadow-sm"
                    >
                      +
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    {isAr ? 'رقم Program Change (0–127):' : 'Program Change (0–127):'}
                  </label>
                  <div dir="ltr" className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMultiPad({
                          ...editingMultiPad,
                          pc: clampMidi(editingMultiPad.pc - 1, 0),
                        })
                      }
                      className="min-w-[44px] h-10 rounded-lg bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-lg active-press shadow-sm"
                    >
                      −
                    </button>
                    <input
                      type="number"
                      min={0}
                      max={127}
                      value={editingMultiPad.pc}
                      onChange={(e) =>
                        setEditingMultiPad({
                          ...editingMultiPad,
                          pc: clampMidi(e.target.value, 0),
                        })
                      }
                      className="flex-1 h-10 bg-[#050507] text-[#BAE6FD] font-mono font-black text-center rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)]"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setEditingMultiPad({
                          ...editingMultiPad,
                          pc: clampMidi(editingMultiPad.pc + 1, 0),
                        })
                      }
                      className="min-w-[44px] h-10 rounded-lg bg-[#0D0E14] hover:bg-[#161822] text-white font-black text-lg active-press shadow-sm"
                    >
                      +
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'قناة MIDI الخاصة بالباد (Channel 1–16):' : 'MIDI Channel (1–16):'}
                </label>
                <select
                  value={editingMultiPad.channel}
                  onChange={(e) =>
                    setEditingMultiPad({
                      ...editingMultiPad,
                      channel: Math.max(1, Math.min(16, Math.round(Number(e.target.value) || 16))),
                    })
                  }
                  className="w-full bg-[#050507] text-[#BAE6FD] font-mono font-bold p-2.5 rounded-lg shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)]"
                >
                  {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                    <option key={ch} value={ch}>
                      {isAr
                        ? `Channel ${ch}${ch === 16 ? ' (Control / KORG Pads)' : ch === 10 ? ' (Drums / Perc)' : ''}`
                        : `Channel ${ch}${ch === 16 ? ' (Control)' : ''}`}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-3">
              <button
                type="button"
                onClick={() => setEditingMultiPad(null)}
                className="px-3 py-2 text-xs font-medium text-neutral-400 hover:text-white bg-[#0D0E14] rounded-lg shadow-sm"
              >
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleTriggerOrganMultiPad(editingMultiPad, true)}
                  className="px-3 py-2 text-xs font-bold text-[#BAE6FD] bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_2px_8px_rgba(0,0,0,0.65)] rounded-lg flex items-center gap-1"
                >
                  <Send className="w-3 h-3" />
                  <span>{isAr ? 'اختبار' : 'Test'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const cleaned: OrganMultiPadConfig = {
                      ...editingMultiPad,
                      name: editingMultiPad.name.trim() || `PAD ${editingMultiPad.id}`,
                      note: clampMidi(editingMultiPad.note, 36),
                      pc: clampMidi(editingMultiPad.pc, 0),
                      channel: Math.max(1, Math.min(16, Math.round(editingMultiPad.channel || 16))),
                    };
                    saveOrganMultiPads(organMultiPads.map((m) => (m.id === cleaned.id ? cleaned : m)));
                    setEditingMultiPad(null);
                    showToast(isAr ? 'تم حفظ إعداد الباد' : 'Multi-Pad Saved');
                  }}
                  className="px-4 py-2 text-xs font-bold text-[#0B0D12] bg-[#38BDF8] hover:bg-sky-300 rounded-lg"
                >
                  {isAr ? 'حفظ' : 'Save'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Floating feedback toast */}
      {toast && (
        <div className="fixed bottom-6 end-6 z-50 bg-[#09090D] shadow-[0_0_24px_rgba(56,189,248,0.28),0_12px_32px_rgba(0,0,0,0.9)] text-[#38BDF8] px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2">
          <Check className="w-4 h-4 text-[#38BDF8]" />
          <span>{toast}</span>
        </div>
      )}

    </div>
  );
};
