import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Sliders,
  Sparkles,
  Power,
  RotateCcw,
  Save,
  Trash2,
  Send,
  Plus,
  Minus,
  Check,
  Activity,
  Volume2,
  X,
  VolumeX,
  Disc3,
} from 'lucide-react';
import { midiEngine } from '../services/midiEngine';
import {
  EqBandState,
  MaxxAudioState,
  MasteringState,
  MasteringPreset,
  MASTERING_STORAGE_KEYS,
  FACTORY_MASTERING_PRESETS,
  createDefaultMasteringState,
  sendMasterEqBandMidi,
  sendFullMasterEqMidi,
  sendMaxxAudioMidi,
  sendFullMasteringSuiteMidi,
  computeTotalEqDbAtFreq,
  computeSingleBandDbAtFreq,
} from '../services/masteringMidi';
import {
  MixerTrackId,
  MidiControlSuiteState,
  MASTERING_SYNC_EVENT,
  getMidiControlSuiteState,
  subscribeMidiControlSuite,
  setMixerTrackVolume,
  setMixerTrackMute,
  setMixerTrackPan,
  resetAllMixerTracks,
  getTrackMidiChannel,
  setFilterCutoffAndResonance,
  setGlobalTransposeValue,
  setGlobalOctaveValue,
  setTempoBpmValue,
} from '../services/midiControlSuite';
import { useScrollSafePress } from '../utils/useScrollSafePress';

interface EffectsMixerSectionProps {
  lang: 'ar' | 'en';
}

const STORAGE_STATE_KEY = MASTERING_STORAGE_KEYS.STATE;
const STORAGE_CUSTOM_PRESETS_KEY = MASTERING_STORAGE_KEYS.CUSTOM_PRESETS;
const STORAGE_ACTIVE_PRESET_KEY = MASTERING_STORAGE_KEYS.ACTIVE_PRESET;
const FACTORY_PRESETS = FACTORY_MASTERING_PRESETS;

const BAND_COLORS = [
  '#38BDF8', // 43Hz Low Shelf (Ice Cyan)
  '#60A5FA', // 76Hz Sub Bass (Sky Blue)
  '#34D399', // 215Hz Low Mid (Emerald)
  '#BAE6FD', // 575Hz Mid (Metallic Ice Silver)
  '#FB923C', // 2734Hz Presence (Copper)
  '#F472B6', // 6502Hz Brilliance (Rose)
  '#A78BFA', // 15464Hz Air Shelf (Violet)
];

const SVG_W = 840;
const SVG_H = 220;
const PAD_L = 42;
const PAD_R = 16;
const PAD_T = 16;
const PAD_B = 26;
const PLOT_W = SVG_W - PAD_L - PAD_R;
const PLOT_H = SVG_H - PAD_T - PAD_B;

const LOG_MIN = Math.log10(20);
const LOG_MAX = Math.log10(20000);

function freqToSvgX(hz: number): number {
  const safe = Math.max(20, Math.min(20000, hz));
  const norm = (Math.log10(safe) - LOG_MIN) / (LOG_MAX - LOG_MIN);
  return PAD_L + norm * PLOT_W;
}

function svgXToFreq(x: number): number {
  const norm = Math.max(0, Math.min(1, (x - PAD_L) / PLOT_W));
  return Math.round(Math.pow(10, LOG_MIN + norm * (LOG_MAX - LOG_MIN)));
}

function dbToSvgY(db: number): number {
  const clamped = Math.max(-13.5, Math.min(13.5, db));
  const norm = (12 - clamped) / 24;
  return PAD_T + norm * PLOT_H;
}

function svgYToDb(y: number): number {
  const norm = (y - PAD_T) / PLOT_H;
  const raw = 12 - norm * 24;
  return Math.round(Math.max(-12, Math.min(12, raw)) * 2) / 2;
}

function formatFreqShort(hz: number): string {
  if (hz >= 10000) return `${(hz / 1000).toFixed(1)}k`;
  if (hz >= 1000) return `${(hz / 1000).toFixed(2).replace(/\.00$/, '')}k`;
  return `${Math.round(hz)}`;
}

export const EffectsMixerSection: React.FC<EffectsMixerSectionProps> = ({ lang }) => {
  const isAr = lang === 'ar';
  const { getPressProps } = useScrollSafePress();

  const [subTab, setSubTab] = useState<'maxx_eq' | 'maxx_audio' | 'midi_mixer'>('maxx_eq');
  const [selectedBandIdx, setSelectedBandIdx] = useState<number>(0);
  const [suiteState, setSuiteState] = useState<MidiControlSuiteState>(() => getMidiControlSuiteState());

  const [state, setState] = useState<MasteringState>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_STATE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<MasteringState>;
        const defaults = createDefaultMasteringState();
        if (Array.isArray(parsed.bands) && parsed.bands.length === 7 && parsed.maxxAudio) {
          return {
            masterEqEnabled: parsed.masterEqEnabled ?? true,
            bands: parsed.bands.map((b, i) => ({
              ...defaults.bands[i],
              ...b,
              defaultFreqHz: defaults.bands[i].defaultFreqHz,
            })),
            maxxAudio: { ...defaults.maxxAudio, ...parsed.maxxAudio },
          };
        }
      }
    } catch (_) {}
    return createDefaultMasteringState();
  });

  const [customPresets, setCustomPresets] = useState<MasteringPreset[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_CUSTOM_PRESETS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (_) {}
    return [];
  });

  const [activePresetId, setActivePresetId] = useState<string>(() => {
    try {
      return localStorage.getItem(STORAGE_ACTIVE_PRESET_KEY) || 'default_preset';
    } catch {
      return 'default_preset';
    }
  });

  const [isSavingPreset, setIsSavingPreset] = useState<boolean>(false);
  const [newPresetName, setNewPresetName] = useState<string>('');
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);

  const allPresets = useMemo(
    () => [...FACTORY_PRESETS, ...customPresets],
    [customPresets]
  );

  const activePreset = useMemo(
    () => allPresets.find((p) => p.id === activePresetId),
    [allPresets, activePresetId]
  );

  // Sync with Voice/Text AI Copilot Suite changes
  useEffect(() => {
    const unsub = subscribeMidiControlSuite(() => {
      setSuiteState(getMidiControlSuiteState());
    });
    const onMasteringSync = () => {
      try {
        const saved = localStorage.getItem(STORAGE_STATE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved) as Partial<MasteringState>;
          const defaults = createDefaultMasteringState();
          if (Array.isArray(parsed.bands) && parsed.bands.length === 7 && parsed.maxxAudio) {
            setState({
              masterEqEnabled: parsed.masterEqEnabled ?? true,
              bands: parsed.bands.map((b, i) => ({
                ...defaults.bands[i],
                ...b,
                defaultFreqHz: defaults.bands[i].defaultFreqHz,
              })),
              maxxAudio: { ...defaults.maxxAudio, ...parsed.maxxAudio },
            });
          }
        }
        const pId = localStorage.getItem(STORAGE_ACTIVE_PRESET_KEY);
        if (pId) setActivePresetId(pId);
      } catch {}
    };
    const onOpenSubTab = (ev: Event) => {
      const detail = (ev as CustomEvent<{ subTab?: 'maxx_eq' | 'maxx_audio' | 'midi_mixer' }>).detail;
      if (detail?.subTab) setSubTab(detail.subTab);
    };
    window.addEventListener(MASTERING_SYNC_EVENT, onMasteringSync);
    window.addEventListener('korg-open-mixer-subtab', onOpenSubTab as EventListener);
    return () => {
      unsub();
      window.removeEventListener(MASTERING_SYNC_EVENT, onMasteringSync);
      window.removeEventListener('korg-open-mixer-subtab', onOpenSubTab as EventListener);
    };
  }, []);

  // Persist mastering state
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_STATE_KEY, JSON.stringify(state));
    } catch (_) {}
  }, [state]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_CUSTOM_PRESETS_KEY, JSON.stringify(customPresets));
    } catch (_) {}
  }, [customPresets]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_ACTIVE_PRESET_KEY, activePresetId);
    } catch (_) {}
  }, [activePresetId]);

  const showToast = useCallback((msg: string) => {
    setStatusFeedback(msg);
  }, []);

  useEffect(() => {
    if (!statusFeedback) return;
    const t = window.setTimeout(() => setStatusFeedback(null), 2200);
    return () => clearTimeout(t);
  }, [statusFeedback]);

  // Coalesced hardware MIDI throttling for smooth drag without flooding USB-OTG / BLE MIDI
  const eqThrottleRef = useRef<number | null>(null);
  const maxxThrottleRef = useRef<number | null>(null);
  const latestMaxxRef = useRef<MaxxAudioState>(state.maxxAudio);
  latestMaxxRef.current = state.maxxAudio;

  useEffect(() => {
    return () => {
      if (eqThrottleRef.current !== null) clearTimeout(eqThrottleRef.current);
      if (maxxThrottleRef.current !== null) clearTimeout(maxxThrottleRef.current);
    };
  }, []);

  const scheduleBandMidi = useCallback(
    (bandIndex: number, band: EqBandState, masterOn: boolean, allBands: EqBandState[], immediate = false) => {
      if (eqThrottleRef.current !== null) {
        clearTimeout(eqThrottleRef.current);
        eqThrottleRef.current = null;
      }
      if (immediate) {
        sendMasterEqBandMidi(bandIndex, band, masterOn, allBands);
        return;
      }
      eqThrottleRef.current = window.setTimeout(() => {
        eqThrottleRef.current = null;
        sendMasterEqBandMidi(bandIndex, band, masterOn, allBands);
      }, 42);
    },
    []
  );

  const scheduleMaxxAudioMidi = useCallback((maxx: MaxxAudioState, immediate = false) => {
    if (maxxThrottleRef.current !== null) {
      clearTimeout(maxxThrottleRef.current);
      maxxThrottleRef.current = null;
    }
    if (immediate) {
      sendMaxxAudioMidi(maxx);
      return;
    }
    maxxThrottleRef.current = window.setTimeout(() => {
      maxxThrottleRef.current = null;
      sendMaxxAudioMidi(maxx);
    }, 42);
  }, []);

  const updateBand = useCallback(
    (
      bandIndex: number,
      patch: Partial<EqBandState>,
      immediateMidi = false
    ) => {
      setActivePresetId('custom_unsaved');
      setState((prev) => {
        const nextBands = prev.bands.map((b, idx) =>
          idx === bandIndex ? { ...b, ...patch } : b
        );
        const updatedBand = nextBands[bandIndex];
        scheduleBandMidi(bandIndex, updatedBand, prev.masterEqEnabled, nextBands, immediateMidi);
        return { ...prev, bands: nextBands };
      });
    },
    [scheduleBandMidi]
  );

  const toggleMasterEq = useCallback(() => {
    setState((prev) => {
      const nextMaster = !prev.masterEqEnabled;
      sendFullMasterEqMidi(prev.bands, nextMaster);
      showToast(
        nextMaster
          ? isAr
            ? 'تم تفعيل MAXX EQ وإرساله للأورج'
            : 'MAXX EQ Enabled & Sent'
          : isAr
            ? 'تم تجاوز MAXX EQ (Bypass)'
            : 'MAXX EQ Bypassed'
      );
      return { ...prev, masterEqEnabled: nextMaster };
    });
  }, [isAr, showToast]);

  const updateMaxxAudio = useCallback(
    (patch: Partial<MaxxAudioState>, immediateMidi = false) => {
      setActivePresetId('custom_unsaved');
      setState((prev) => {
        const nextMaxx = { ...prev.maxxAudio, ...patch };
        scheduleMaxxAudioMidi(nextMaxx, immediateMidi);
        return { ...prev, maxxAudio: nextMaxx };
      });
    },
    [scheduleMaxxAudioMidi]
  );

  const applyPreset = useCallback(
    (preset: MasteringPreset) => {
      const cloned: MasteringState = {
        masterEqEnabled: preset.state.masterEqEnabled,
        bands: preset.state.bands.map((b) => ({ ...b })),
        maxxAudio: { ...preset.state.maxxAudio },
      };
      setState(cloned);
      setActivePresetId(preset.id);
      sendFullMasteringSuiteMidi(cloned);
      showToast(
        isAr
          ? `تم تفعيل البريسيت: ${preset.nameAr}`
          : `Preset Loaded: ${preset.nameEn}`
      );
    },
    [isAr, showToast]
  );

  const handleRestoreDefaultPreset = useCallback(() => {
    applyPreset(FACTORY_PRESETS[0]);
  }, [applyPreset]);

  const handleSaveCustomPreset = () => {
    const trimmed = newPresetName.trim();
    if (!trimmed) return;
    const id = `custom_${Date.now()}`;
    const newPreset: MasteringPreset = {
      id,
      nameAr: trimmed,
      nameEn: trimmed,
      isFactory: false,
      state: {
        masterEqEnabled: state.masterEqEnabled,
        bands: state.bands.map((b) => ({ ...b })),
        maxxAudio: { ...state.maxxAudio },
      },
    };
    setCustomPresets((prev) => [...prev, newPreset]);
    setActivePresetId(id);
    setNewPresetName('');
    setIsSavingPreset(false);
    showToast(isAr ? `تم حفظ البريسيت "${trimmed}"` : `Saved preset "${trimmed}"`);
  };

  const handleDeleteCustomPreset = (id: string) => {
    setCustomPresets((prev) => prev.filter((p) => p.id !== id));
    if (activePresetId === id) {
      setActivePresetId('custom_unsaved');
    }
    showToast(isAr ? 'تم حذف البريسيت' : 'Preset deleted');
  };

  const handleSendAllToOrgan = () => {
    sendFullMasteringSuiteMidi(state);
    showToast(
      isAr
        ? 'تم إرسال كامل إعدادات MAXX EQ و MAXX AUDIO للأورج (USB + BLE)'
        : 'Full Mastering Suite sent via MIDI (USB + BLE)'
    );
  };

  // Build SVG EQ Frequency Response Path (180 log-spaced points)
  const { totalPathD, areaPathD, selectedBandPathD } = useMemo(() => {
    const numPoints = 180;
    const pts: Array<{ x: number; y: number }> = [];
    const selPts: Array<{ x: number; y: number }> = [];
    const selectedBand = state.bands[selectedBandIdx];

    for (let i = 0; i <= numPoints; i++) {
      const t = i / numPoints;
      const freq = Math.pow(10, LOG_MIN + t * (LOG_MAX - LOG_MIN));
      const x = PAD_L + t * PLOT_W;

      const totalDb = computeTotalEqDbAtFreq(freq, state.bands, state.masterEqEnabled);
      const y = dbToSvgY(totalDb);
      pts.push({ x, y });

      const selDb =
        state.masterEqEnabled && selectedBand
          ? computeSingleBandDbAtFreq(freq, selectedBand, selectedBandIdx)
          : 0;
      selPts.push({ x, y: dbToSvgY(selDb) });
    }

    const totalLine = pts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');

    const zeroY = dbToSvgY(0).toFixed(1);
    const area = `${totalLine} L ${pts[pts.length - 1].x.toFixed(1)} ${zeroY} L ${pts[0].x.toFixed(1)} ${zeroY} Z`;

    const selLine = selPts
      .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
      .join(' ');
    const selArea = `${selLine} L ${selPts[selPts.length - 1].x.toFixed(1)} ${zeroY} L ${selPts[0].x.toFixed(1)} ${zeroY} Z`;

    return {
      totalPathD: totalLine,
      areaPathD: area,
      selectedBandPathD: selArea,
    };
  }, [state.bands, state.masterEqEnabled, selectedBandIdx]);

  // Interactive SVG Node Dragging (Gain Y & Freq X)
  const svgRef = useRef<SVGSVGElement | null>(null);
  const draggingGraphBandRef = useRef<number | null>(null);

  const updateBandFromSvgPointer = useCallback(
    (clientX: number, clientY: number, bandIdx: number, immediateMidi: boolean) => {
      const svg = svgRef.current;
      if (!svg) return;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;

      const viewX = ((clientX - rect.left) / rect.width) * SVG_W;
      const viewY = ((clientY - rect.top) / rect.height) * SVG_H;

      const nextFreq = svgXToFreq(viewX);
      const nextGain = svgYToDb(viewY);
      updateBand(
        bandIdx,
        { freqHz: nextFreq, gainDb: nextGain },
        immediateMidi
      );
    },
    [updateBand]
  );

  // Vertical Fader Drag Handler per Band Strip
  const activeFaderBandRef = useRef<{ idx: number; el: HTMLDivElement } | null>(null);

  const updateFaderGainFromClientY = useCallback(
    (clientY: number, bandIdx: number, el: HTMLDivElement, immediateMidi: boolean) => {
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) return;
      const norm = Math.max(0, Math.min(1, (clientY - rect.top) / rect.height));
      const gainDb = Math.round((12 - norm * 24) * 2) / 2; // 0.5 dB steps (-12..+12)
      updateBand(bandIdx, { gainDb }, immediateMidi);
    },
    [updateBand]
  );

  const isConnected = midiEngine.hasConnectedOutput();
  const gridFreqs = [20, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 20000];
  const gridDbs = [12, 6, 0, -6, -12];

  const selectedBand = state.bands[selectedBandIdx] || state.bands[0];

  return (
    <div className="space-y-3 pb-6 touch-pan-y select-none">
      {/* Korg Pa3X / Pa4X GLOBAL: Mastering Suite Top Header Card */}
      <div className="oled-metal-panel rounded-2xl p-3 sm:p-4 shadow-2xl">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          {/* Left: KORG GLOBAL Title + Sub-Tab Switcher (MAXX EQ | MAXX AUDIO) */}
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#38BDF8]/20 to-[#0284C7]/10 flex items-center justify-center shadow-[inset_0_1px_0_rgba(56,189,248,0.22),0_0_14px_rgba(56,189,248,0.22)]">
                <Sliders className="w-5 h-5 text-[#BAE6FD]" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="px-1.5 py-0.5 rounded bg-[#38BDF8]/15 shadow-[inset_0_1px_0_rgba(56,189,248,0.22)] text-[#7DD3FC] text-[10px] font-black tracking-wider uppercase">
                    GLOBAL
                  </span>
                  <h2 className="text-sm sm:text-base font-black tracking-tight text-white">
                    Mastering Suite
                  </h2>
                </div>
                <p className="text-[11px] text-neutral-400">
                  {isAr
                    ? 'معالج الماسترينغ الاحترافي · إرسال MIDI فوري للأورج'
                    : 'Korg Pa3X / Pa4X Master Processor · Direct Hardware MIDI Out'}
                </p>
              </div>
            </div>

            {/* Hardware Sub-Tabs: MAXX EQ / MAXX AUDIO / MIDI MIXER */}
            <div className="flex flex-wrap items-center p-1 rounded-xl bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.88)] gap-1">
              <button
                type="button"
                {...getPressProps('tab_maxx_eq', () => setSubTab('maxx_eq'))}
                className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-black tracking-wide transition-all flex items-center gap-1.5 ${
                  subTab === 'maxx_eq'
                    ? 'hardware-keycap-gold-active text-[#0B0D12] shadow-lg'
                    : 'text-neutral-300 hover:text-white'
                }`}
              >
                <Activity className="w-3.5 h-3.5" />
                <span>MAXX EQ</span>
              </button>
              <button
                type="button"
                {...getPressProps('tab_maxx_audio', () => setSubTab('maxx_audio'))}
                className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-black tracking-wide transition-all flex items-center gap-1.5 ${
                  subTab === 'maxx_audio'
                    ? 'crystal-sapphire-jewel-active text-white shadow-lg'
                    : 'text-neutral-300 hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>MAXX AUDIO</span>
              </button>
              <button
                type="button"
                {...getPressProps('tab_midi_mixer', () => setSubTab('midi_mixer'))}
                className={`px-3 sm:px-4 py-2 rounded-lg text-xs font-black tracking-wide transition-all flex items-center gap-1.5 ${
                  subTab === 'midi_mixer'
                    ? 'crystal-emerald-jewel-active text-[#0B0D12] shadow-lg'
                    : 'text-neutral-300 hover:text-white'
                }`}
              >
                <Disc3 className="w-3.5 h-3.5" />
                <span>{isAr ? 'ميكسر MIDI' : 'MIDI MIXER'}</span>
              </button>
            </div>
          </div>

          {/* Right: Preset Selector + Default Preset + Master Power + Send */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Preset Selector */}
            <div className="flex items-center gap-1.5 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.88)] rounded-xl px-2.5 py-1.5">
              <span className="text-[10px] font-black text-[#7DD3FC] uppercase tracking-wider">
                {isAr ? 'البريسيت:' : 'PRESET:'}
              </span>
              <select
                value={activePresetId}
                onChange={(e) => {
                  const chosen = allPresets.find((p) => p.id === e.target.value);
                  if (chosen) applyPreset(chosen);
                }}
                aria-label="Mastering Preset"
                className="bg-transparent text-xs font-bold text-white focus:outline-none cursor-pointer max-w-[170px] sm:max-w-[220px]"
              >
                {activePresetId === 'custom_unsaved' && (
                  <option value="custom_unsaved" className="bg-[#0B0B0E] text-[#7DD3FC]">
                    {isAr ? '★ تعديل مخصص (غير محفوظ)' : '★ Custom (Unsaved)'}
                  </option>
                )}
                <optgroup label={isAr ? 'بريسيتات المصنع' : 'Factory Presets'} className="bg-[#0B0B0E] text-neutral-300">
                  {FACTORY_PRESETS.map((p) => (
                    <option key={p.id} value={p.id} className="bg-[#0B0B0E] text-white">
                      {isAr ? p.nameAr : p.nameEn}
                    </option>
                  ))}
                </optgroup>
                {customPresets.length > 0 && (
                  <optgroup label={isAr ? 'بريسيتاتي المحفوظة' : 'Saved User Presets'} className="bg-[#0B0B0E] text-[#BAE6FD]">
                    {customPresets.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#0B0B0E] text-white">
                        {p.nameEn}
                      </option>
                    ))}
                  </optgroup>
                )}
              </select>

              {activePreset && !activePreset.isFactory && (
                <button
                  type="button"
                  title={isAr ? 'حذف البريسيت' : 'Delete preset'}
                  {...getPressProps(`del_preset_${activePreset.id}`, () =>
                    handleDeleteCustomPreset(activePreset.id)
                  )}
                  className="p-1 rounded-md text-rose-400 hover:bg-rose-500/20 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Save Custom Preset Toggle */}
            {!isSavingPreset ? (
              <button
                type="button"
                {...getPressProps('open_save_preset', () => setIsSavingPreset(true))}
                className="px-3 py-2 rounded-xl hardware-keycap-dark text-[11px] font-bold text-[#BAE6FD] hover:text-white flex items-center gap-1.5"
              >
                <Save className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span>{isAr ? 'حفظ' : 'Save'}</span>
              </button>
            ) : (
              <div className="flex items-center gap-1 bg-[#050507] ring-1 ring-[#38BDF8]/50 rounded-xl p-1">
                <input
                  type="text"
                  value={newPresetName}
                  onChange={(e) => setNewPresetName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleSaveCustomPreset();
                    if (e.key === 'Escape') setIsSavingPreset(false);
                  }}
                  placeholder={isAr ? 'اسم البريسيت...' : 'Preset name...'}
                  className="bg-transparent px-2 py-1 text-xs text-white placeholder-neutral-500 focus:outline-none w-28 sm:w-36"
                  autoFocus
                />
                <button
                  type="button"
                  {...getPressProps('confirm_save_preset', handleSaveCustomPreset)}
                  className="p-1.5 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/35"
                >
                  <Check className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  {...getPressProps('cancel_save_preset', () => setIsSavingPreset(false))}
                  className="p-1.5 rounded-lg bg-white/5 text-neutral-400 hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Default Preset Button */}
            <button
              type="button"
              {...getPressProps('default_preset_btn', handleRestoreDefaultPreset)}
              className="px-3 py-2 rounded-xl hardware-keycap-dark text-[11px] font-black text-sky-200 hover:text-white flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5 text-sky-400" />
              <span>Default Preset</span>
            </button>

            {/* Master EQ / MaxxAudio On-Off LED Toggle */}
            <button
              type="button"
              {...getPressProps('master_power_toggle', () =>
                subTab === 'maxx_eq'
                  ? toggleMasterEq()
                  : updateMaxxAudio({ enabled: !state.maxxAudio.enabled }, true)
              )}
              className={`px-3 py-2 rounded-xl text-[11px] font-black flex items-center gap-1.5 transition-all ${
                (subTab === 'maxx_eq' ? state.masterEqEnabled : state.maxxAudio.enabled)
                  ? 'crystal-emerald-jewel-active text-[#0B0D12]'
                  : 'hardware-keycap-dark text-neutral-400'
              }`}
            >
              <Power className="w-3.5 h-3.5" />
              <span>
                {subTab === 'maxx_eq'
                  ? state.masterEqEnabled
                    ? 'EQ ON'
                    : 'EQ OFF'
                  : state.maxxAudio.enabled
                    ? 'MAXX ON'
                    : 'MAXX OFF'}
              </span>
            </button>

            {/* Send Full MIDI Now */}
            <button
              type="button"
              {...getPressProps('send_all_midi', handleSendAllToOrgan)}
              className="px-3 py-2 rounded-xl hardware-keycap-gold text-[11px] font-black text-[#0B0D12] flex items-center gap-1.5 active-press"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isAr ? 'إرسال للأورج' : 'Send MIDI'}</span>
            </button>
          </div>
        </div>

        {/* Status Bar / Live Connection Strip */}
        <div className="mt-2.5 pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex items-center gap-2 text-neutral-400">
            <span
              className={`w-2 h-2 rounded-full ${
                isConnected
                  ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.9)]'
                  : 'bg-[#38BDF8]'
              }`}
            />
            <span>
              {isConnected
                ? isAr
                  ? 'إرسال فوري عبر MIDI (USB + BLE) · قنوات الأصوات Ch 1..16 محمية'
                  : 'Live MIDI Out (USB + BLE) · Voice/Style channels Ch 1..16 untouched'
                : isAr
                  ? 'جاهز للإرسال عند توصيل الكابل أو البلوتوث (Ch 1..16 محمية)'
                  : 'Ready to transmit on USB/BLE connection (Ch 1..16 protected)'}
            </span>
          </div>
          {statusFeedback && (
            <span className="px-2.5 py-0.5 rounded-full bg-emerald-500/20 shadow-[0_0_10px_rgba(16,185,129,0.25)] text-emerald-300 font-bold">
              {statusFeedback}
            </span>
          )}
        </div>
      </div>

      {/* ==================== TAB 1: MAXX EQ (7-Band Master Parametric EQ) ==================== */}
      {subTab === 'maxx_eq' && (
        <div className="space-y-3">
          {/* Live 7-Band EQ Frequency Curve Display (Korg Pa3X / Pa4X OLED Graph) */}
          <div className="retina-gold-card rounded-2xl p-3 sm:p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-black tracking-wide text-[#BAE6FD] uppercase">
                  7-Band Master Parametric EQ Curve
                </span>
                <span className="text-[10px] font-mono text-neutral-400">
                  20Hz – 20kHz · ±12.0 dB
                </span>
              </div>
              {selectedBand && (
                <div className="flex items-center gap-2 px-2.5 py-1 rounded-lg bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-[11px] font-mono">
                  <span
                    className="w-2.5 h-2.5 rounded-full"
                    style={{ backgroundColor: BAND_COLORS[selectedBandIdx] }}
                  />
                  <span className="font-bold text-white">B{selectedBand.id}:</span>
                  <span className="text-sky-300">{selectedBand.freqHz}Hz</span>
                  <span
                    className={
                      selectedBand.gainDb > 0
                        ? 'text-emerald-400 font-bold'
                        : selectedBand.gainDb < 0
                          ? 'text-rose-400 font-bold'
                          : 'text-neutral-300'
                    }
                  >
                    {selectedBand.gainDb >= 0
                      ? `+${selectedBand.gainDb.toFixed(1)}`
                      : selectedBand.gainDb.toFixed(1)}
                    dB
                  </span>
                  <span className="text-[#BAE6FD]">Q={selectedBand.q.toFixed(1)}</span>
                </div>
              )}
            </div>

            {/* Interactive SVG Curve */}
            <div className="relative rounded-xl overflow-hidden bg-[#000000] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)]">
              <svg
                ref={svgRef}
                viewBox={`0 0 ${SVG_W} ${SVG_H}`}
                className="w-full h-[180px] sm:h-[225px] touch-none select-none block"
                onPointerMove={(e) => {
                  if (draggingGraphBandRef.current === null) return;
                  updateBandFromSvgPointer(
                    e.clientX,
                    e.clientY,
                    draggingGraphBandRef.current,
                    false
                  );
                }}
                onPointerUp={(e) => {
                  if (draggingGraphBandRef.current === null) return;
                  const idx = draggingGraphBandRef.current;
                  draggingGraphBandRef.current = null;
                  updateBandFromSvgPointer(e.clientX, e.clientY, idx, true);
                }}
                onPointerCancel={() => {
                  draggingGraphBandRef.current = null;
                }}
              >
                <defs>
                  <linearGradient id="eqAreaGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#38BDF8" stopOpacity="0.35" />
                    <stop offset="50%" stopColor="#0EA5E9" stopOpacity="0.08" />
                    <stop offset="100%" stopColor="#E2E8F0" stopOpacity="0.24" />
                  </linearGradient>
                  <linearGradient id="eqLineGrad" x1="0" y1="0" x2="1" y2="0">
                    <stop offset="0%" stopColor="#38BDF8" />
                    <stop offset="50%" stopColor="#BAE6FD" />
                    <stop offset="100%" stopColor="#A78BFA" />
                  </linearGradient>
                </defs>

                {/* Horizontal dB Gridlines */}
                {gridDbs.map((db) => {
                  const y = dbToSvgY(db);
                  const isZero = db === 0;
                  return (
                    <g key={db}>
                      <line
                        x1={PAD_L}
                        y1={y}
                        x2={SVG_W - PAD_R}
                        y2={y}
                        stroke={isZero ? 'rgba(56, 189, 248, 0.38)' : 'rgba(255, 255, 255, 0.08)'}
                        strokeWidth={isZero ? 1.2 : 0.8}
                        strokeDasharray={isZero ? undefined : '3 3'}
                      />
                      <text
                        x={PAD_L - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        fill={isZero ? '#7DD3FC' : '#64748B'}
                        fontSize="10"
                        fontFamily="monospace"
                        fontWeight={isZero ? 'bold' : 'normal'}
                      >
                        {db > 0 ? `+${db}` : db}
                      </text>
                    </g>
                  );
                })}

                {/* Vertical Frequency Gridlines */}
                {gridFreqs.map((freq) => {
                  const x = freqToSvgX(freq);
                  return (
                    <g key={freq}>
                      <line
                        x1={x}
                        y1={PAD_T}
                        x2={x}
                        y2={SVG_H - PAD_B}
                        stroke="rgba(255, 255, 255, 0.08)"
                        strokeWidth={0.8}
                      />
                      <text
                        x={x}
                        y={SVG_H - 8}
                        textAnchor="middle"
                        fill="#64748B"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {formatFreqShort(freq)}
                      </text>
                    </g>
                  );
                })}

                {/* Selected Band Isolated Fill */}
                <path
                  d={selectedBandPathD}
                  fill={BAND_COLORS[selectedBandIdx]}
                  fillOpacity={state.masterEqEnabled ? 0.16 : 0.04}
                />

                {/* Combined 7-Band Composite Area Fill */}
                <path
                  d={areaPathD}
                  fill="url(#eqAreaGrad)"
                  opacity={state.masterEqEnabled ? 1 : 0.25}
                />

                {/* Combined 7-Band Composite Frequency Curve */}
                <path
                  d={totalPathD}
                  fill="none"
                  stroke={state.masterEqEnabled ? 'url(#eqLineGrad)' : '#475569'}
                  strokeWidth={state.masterEqEnabled ? 2.6 : 1.5}
                  strokeLinecap="round"
                />

                {/* Draggable Band Control Handles */}
                {state.bands.map((band, idx) => {
                  const cx = freqToSvgX(band.freqHz);
                  const cy = dbToSvgY(band.enabled ? band.gainDb : 0);
                  const isSelected = selectedBandIdx === idx;
                  const color = BAND_COLORS[idx];
                  return (
                    <g
                      key={band.id}
                      className="cursor-grab active:cursor-grabbing"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        svgRef.current?.setPointerCapture?.(e.pointerId);
                        draggingGraphBandRef.current = idx;
                        setSelectedBandIdx(idx);
                      }}
                    >
                      {isSelected && (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={13}
                          fill={color}
                          fillOpacity={0.22}
                          stroke={color}
                          strokeWidth={1}
                        />
                      )}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isSelected ? 8 : 6.5}
                        fill={band.enabled && state.masterEqEnabled ? color : '#1E293B'}
                        stroke="#0B0D12"
                        strokeWidth={1.6}
                      />
                      <text
                        x={cx}
                        y={cy + 3}
                        textAnchor="middle"
                        fill={band.enabled && state.masterEqEnabled ? '#0B0D12' : '#94A3B8'}
                        fontSize="8.5"
                        fontWeight="900"
                        fontFamily="monospace"
                        pointerEvents="none"
                      >
                        {band.id}
                      </text>
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* 7 Band Control Columns — Always 7 Side-by-Side (43Hz..15464Hz) */}
          <div dir="ltr" className="grid grid-cols-7 gap-1 sm:gap-2 touch-pan-y">
            {state.bands.map((band, idx) => {
              const color = BAND_COLORS[idx];
              const isSelected = selectedBandIdx === idx;
              const isActive = state.masterEqEnabled && band.enabled;
              const gainPct = ((12 - band.gainDb) / 24) * 100; // 0% = +12dB, 50% = 0dB, 100% = -12dB
              const freqStep = band.freqHz < 200 ? 2 : band.freqHz < 1000 ? 10 : band.freqHz < 5000 ? 50 : 150;

              return (
                <div
                  key={band.id}
                  onPointerDown={() => setSelectedBandIdx(idx)}
                  className={`oled-metal-panel rounded-xl sm:rounded-2xl p-1 sm:p-2 flex flex-col gap-1 sm:gap-1.5 transition-all min-w-0 ${
                    isSelected
                      ? 'ring-1 ring-[#38BDF8]/75 shadow-[0_0_16px_rgba(56,189,248,0.22)]'
                      : ''
                  } ${!isActive ? 'opacity-70' : ''}`}
                >
                  {/* Column Header: Band # + Independent On/Off Button */}
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-1">
                    <div className="flex items-center gap-1">
                      <span
                        className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-full shrink-0"
                        style={{
                          backgroundColor: isActive ? color : '#475569',
                          boxShadow: isActive ? `0 0 8px ${color}` : undefined,
                        }}
                      />
                      <span className="text-[9px] sm:text-[11px] font-black tracking-wide text-white">
                        {idx === 0
                          ? 'LOW'
                          : idx === 6
                            ? 'HIGH'
                            : `B${band.id}`}
                      </span>
                    </div>

                    <button
                      type="button"
                      {...getPressProps(`band_onoff_${band.id}`, () =>
                        updateBand(idx, { enabled: !band.enabled }, true)
                      )}
                      className={`w-full sm:w-auto px-1 sm:px-2 py-0.5 rounded-md text-[8px] sm:text-[10px] font-black tracking-wide transition-all text-center ${
                        band.enabled
                          ? 'bg-emerald-500/25 text-emerald-300 shadow-[0_0_10px_rgba(16,185,129,0.28)]'
                          : 'bg-[#09090D] text-neutral-500'
                      }`}
                    >
                      {band.enabled ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {/* GAIN Readout & Quick Reset to 0dB */}
                  <div className="flex items-center justify-center sm:justify-between bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-lg px-1 sm:px-2 py-0.5 sm:py-1">
                    <span className="hidden sm:inline text-[9px] font-bold text-neutral-400 uppercase">GAIN</span>
                    <button
                      type="button"
                      title={isAr ? 'تصفير 0.0 dB' : 'Reset to 0.0 dB'}
                      {...getPressProps(`reset_gain_${band.id}`, () =>
                        updateBand(idx, { gainDb: 0 }, true)
                      )}
                      className={`text-[10px] sm:text-xs font-mono font-black tabular-nums ${
                        band.gainDb > 0
                          ? 'text-emerald-400'
                          : band.gainDb < 0
                            ? 'text-rose-400'
                            : 'text-[#BAE6FD]'
                      }`}
                    >
                      {band.gainDb >= 0
                        ? `+${band.gainDb.toFixed(1)}`
                        : band.gainDb.toFixed(1)}
                      <span className="hidden md:inline text-[9px] text-neutral-400 ms-0.5">dB</span>
                    </button>
                  </div>

                  {/* Vertical Hardware Fader (-12dB to +12dB) */}
                  <div className="flex items-center justify-center gap-1 py-0.5">
                    <div className="hidden sm:flex flex-col justify-between h-28 sm:h-32 text-[8px] font-mono text-neutral-500 py-0.5">
                      <span>+12</span>
                      <span className="text-[#38BDF8]/80">0</span>
                      <span>-12</span>
                    </div>

                    <div
                      data-no-taptic="true"
                      className="relative w-full max-w-[34px] sm:w-10 h-28 sm:h-32 rounded-xl bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] touch-none cursor-ns-resize flex items-center justify-center"
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        const el = e.currentTarget;
                        el.setPointerCapture?.(e.pointerId);
                        activeFaderBandRef.current = { idx, el };
                        setSelectedBandIdx(idx);
                        updateFaderGainFromClientY(e.clientY, idx, el, false);
                      }}
                      onPointerMove={(e) => {
                        const active = activeFaderBandRef.current;
                        if (!active || active.idx !== idx) return;
                        updateFaderGainFromClientY(e.clientY, idx, active.el, false);
                      }}
                      onPointerUp={(e) => {
                        const active = activeFaderBandRef.current;
                        if (!active || active.idx !== idx) return;
                        activeFaderBandRef.current = null;
                        updateFaderGainFromClientY(e.clientY, idx, active.el, true);
                      }}
                      onPointerCancel={() => {
                        activeFaderBandRef.current = null;
                      }}
                    >
                      {/* Center 0dB line */}
                      <div className="absolute left-1 right-1 top-1/2 h-[1px] bg-[#38BDF8]/45 pointer-events-none" />

                      {/* Track groove */}
                      <div className="w-1.5 h-[92px] sm:h-[108px] rounded-full bg-neutral-900 relative overflow-hidden pointer-events-none">
                        {/* Fill from 0dB center */}
                        {band.gainDb >= 0 ? (
                          <div
                            className="absolute left-0 right-0 bottom-1/2 rounded-t-full"
                            style={{
                              height: `${(band.gainDb / 12) * 50}%`,
                              backgroundColor: isActive ? color : '#475569',
                            }}
                          />
                        ) : (
                          <div
                            className="absolute left-0 right-0 top-1/2 rounded-b-full"
                            style={{
                              height: `${(Math.abs(band.gainDb) / 12) * 50}%`,
                              backgroundColor: isActive ? color : '#475569',
                            }}
                          />
                        )}
                      </div>

                      {/* Machined Metallic Silver Fader Cap */}
                      <div
                        className="absolute left-1 right-1 sm:left-1.5 sm:right-1.5 h-3.5 sm:h-4 rounded-md bg-gradient-to-b from-slate-200 via-slate-400 to-slate-700 shadow-[inset_0_1px_0_rgba(255,255,255,0.6),0_2px_6px_rgba(0,0,0,0.9)] flex items-center justify-center pointer-events-none"
                        style={{
                          top: `calc(${Math.max(8, Math.min(92, gainPct))}% - 7px)`,
                        }}
                      >
                        <div
                          className="w-3.5 sm:w-4 h-[2px] rounded-full"
                          style={{ backgroundColor: isActive ? color : '#94A3B8' }}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Fine - / 0 / + Strip (Compact row keeps all 7 bands wide on mobile) */}
                  <div className="grid grid-cols-3 gap-0.5 sm:gap-1">
                    <button
                      type="button"
                      aria-label={`Decrease Band ${band.id} Gain`}
                      {...getPressProps(`gain_minus_${band.id}`, () =>
                        updateBand(
                          idx,
                          { gainDb: Math.max(-12, Math.round((band.gainDb - 0.5) * 2) / 2) },
                          true
                        )
                      )}
                      className="h-6 rounded-md hardware-keycap-dark flex items-center justify-center text-neutral-200 hover:text-white"
                    >
                      <Minus className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Reset Band ${band.id} Gain`}
                      {...getPressProps(`gain_zero_${band.id}`, () =>
                        updateBand(idx, { gainDb: 0 }, true)
                      )}
                      className="h-6 rounded-md bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-[9px] font-mono font-bold text-[#7DD3FC] hover:text-white flex items-center justify-center"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      aria-label={`Increase Band ${band.id} Gain`}
                      {...getPressProps(`gain_plus_${band.id}`, () =>
                        updateBand(
                          idx,
                          { gainDb: Math.min(12, Math.round((band.gainDb + 0.5) * 2) / 2) },
                          true
                        )
                      )}
                      className="h-6 rounded-md hardware-keycap-dark flex items-center justify-center text-neutral-200 hover:text-white"
                    >
                      <Plus className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                    </button>
                  </div>

                  {/* FREQ Control */}
                  <div className="bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-lg sm:rounded-xl p-1 sm:p-1.5 space-y-0.5 sm:space-y-1">
                    <div className="flex items-center justify-center sm:justify-between">
                      <span className="hidden sm:inline text-[9px] font-bold text-neutral-400 uppercase">FREQ</span>
                      <button
                        type="button"
                        title={
                          isAr
                            ? `إرجاع التردد الأصلي ${band.defaultFreqHz}Hz`
                            : `Reset to ${band.defaultFreqHz}Hz`
                        }
                        {...getPressProps(`reset_freq_${band.id}`, () =>
                          updateBand(idx, { freqHz: band.defaultFreqHz }, true)
                        )}
                        className="text-[8px] sm:text-[11px] font-mono font-black text-sky-300 hover:text-white truncate"
                      >
                        {formatFreqShort(band.freqHz)}
                      </button>
                    </div>
                    <div className="flex items-center gap-0.5 sm:gap-1">
                      <button
                        type="button"
                        aria-label={`Decrease Band ${band.id} Frequency`}
                        {...getPressProps(`freq_minus_${band.id}`, () =>
                          updateBand(
                            idx,
                            { freqHz: Math.max(20, band.freqHz - freqStep) },
                            true
                          )
                        )}
                        className="flex-1 py-0.5 sm:py-1 rounded bg-white/5 hover:bg-white/10 flex items-center justify-center text-neutral-300"
                      >
                        <Minus className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Increase Band ${band.id} Frequency`}
                        {...getPressProps(`freq_plus_${band.id}`, () =>
                          updateBand(
                            idx,
                            { freqHz: Math.min(20000, band.freqHz + freqStep) },
                            true
                          )
                        )}
                        className="flex-1 py-0.5 sm:py-1 rounded bg-white/5 hover:bg-white/10 flex items-center justify-center text-neutral-300"
                      >
                        <Plus className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                      </button>
                    </div>
                  </div>

                  {/* Q Factor Control (0.4 .. 10.0) */}
                  <div className="bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-lg sm:rounded-xl p-1 sm:p-1.5 space-y-0.5 sm:space-y-1">
                    <div className="flex items-center justify-center sm:justify-between">
                      <span className="hidden sm:inline text-[9px] font-bold text-neutral-400 uppercase">Q</span>
                      <span className="text-[9px] sm:text-[11px] font-mono font-black text-[#BAE6FD]">
                        <span className="sm:hidden text-[8px] text-neutral-500">Q</span>{band.q.toFixed(1)}
                      </span>
                    </div>
                    <div className="flex items-center gap-0.5 sm:gap-1">
                      <button
                        type="button"
                        aria-label={`Decrease Band ${band.id} Q`}
                        {...getPressProps(`q_minus_${band.id}`, () =>
                          updateBand(
                            idx,
                            { q: Math.max(0.4, Math.round((band.q - 0.1) * 10) / 10) },
                            true
                          )
                        )}
                        className="flex-1 py-0.5 sm:py-1 rounded bg-white/5 hover:bg-white/10 flex items-center justify-center text-neutral-300"
                      >
                        <Minus className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Increase Band ${band.id} Q`}
                        {...getPressProps(`q_plus_${band.id}`, () =>
                          updateBand(
                            idx,
                            { q: Math.min(10.0, Math.round((band.q + 0.1) * 10) / 10) },
                            true
                          )
                        )}
                        className="flex-1 py-0.5 sm:py-1 rounded bg-white/5 hover:bg-white/10 flex items-center justify-center text-neutral-300"
                      >
                        <Plus className="w-2.5 h-2.5 sm:w-3 sm:h-3" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ==================== TAB 2: MAXX AUDIO (Waves MaxxAudio® Suite) ==================== */}
      {subTab === 'maxx_audio' && (
        <div className="space-y-3">
          <div className="retina-gold-card rounded-2xl p-4 space-y-4">
            {/* MaxxAudio Top Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3 pb-2">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-sky-500/20 shadow-[inset_0_1px_0_rgba(56,189,248,0.25)] flex items-center justify-center">
                  <Volume2 className="w-5 h-5 text-sky-300" />
                </div>
                <div>
                  <h3 className="text-sm font-black tracking-wide text-white uppercase">
                    WAVES MAXX AUDIO® Suite
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    {isAr
                      ? 'معالج الديناميك والباص والوضوح الصوتي العالمي'
                      : 'Global Mastering Dynamics, Bass Extension & Stereo Imaging'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  {...getPressProps('maxx_limiter_toggle', () =>
                    updateMaxxAudio(
                      { limiterEnabled: !state.maxxAudio.limiterEnabled },
                      true
                    )
                  )}
                  className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition-all ${
                    state.maxxAudio.limiterEnabled
                      ? 'bg-[#38BDF8]/18 ring-1 ring-[#38BDF8]/55 text-[#BAE6FD]'
                      : 'bg-[#09090D] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] text-neutral-400'
                  }`}
                >
                  {state.maxxAudio.limiterEnabled ? 'LIMITER: ON' : 'LIMITER: OFF'}
                </button>
              </div>
            </div>

            {/* Signature MaxxAudio + MAXX REVERB / SPACE Controls Grid */}
            <div
              className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 transition-opacity ${
                state.maxxAudio.enabled ? 'opacity-100' : 'opacity-50'
              }`}
            >
              {(
                [
                  {
                    key: 'maxxBass' as const,
                    title: 'MaxxBass',
                    descAr: 'عمق الباز CC#72/73/93',
                    descEn: 'Sub-Bass CC#72/73/93',
                    accent: '#38BDF8',
                  },
                  {
                    key: 'maxxTreble' as const,
                    title: 'MaxxTreble',
                    descAr: 'بريق التربل CC#74',
                    descEn: 'Brightness Cutoff CC#74',
                    accent: '#BAE6FD',
                  },
                  {
                    key: 'maxxStereo' as const,
                    title: 'MaxxStereo',
                    descAr: 'اتساع الكورس CC#93',
                    descEn: 'Chorus Width CC#93',
                    accent: '#34D399',
                  },
                  {
                    key: 'maxxReverb' as const,
                    title: 'MAXX REVERB',
                    descAr: 'الصدى الفوري CC#91',
                    descEn: 'Space Reverb CC#91',
                    accent: '#C084FC',
                  },
                  {
                    key: 'maxxVolume' as const,
                    title: 'MaxxVolume',
                    descAr: 'حضور الصوت CC#11',
                    descEn: 'Stage Expression CC#11',
                    accent: '#FB923C',
                  },
                ] as const
              ).map((mod) => {
                const value = state.maxxAudio[mod.key] ?? 40;
                return (
                  <div
                    key={mod.key}
                    className="oled-subpanel rounded-2xl p-3.5 space-y-3"
                  >
                    <div className="flex items-center justify-between">
                      <div>
                        <div className="text-sm font-black text-white">{mod.title}</div>
                        <div className="text-[10px] text-neutral-400">
                          {isAr ? mod.descAr : mod.descEn}
                        </div>
                      </div>
                      <span
                        className="text-base font-mono font-black px-2 py-0.5 rounded-lg bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]"
                        style={{ color: mod.accent }}
                      >
                        {value}%
                      </span>
                    </div>

                    {/* Visual Segment Bar */}
                    <div className="grid grid-cols-12 gap-1 h-3">
                      {Array.from({ length: 12 }).map((_, segIdx) => {
                        const threshold = ((segIdx + 1) / 12) * 100;
                        const lit = state.maxxAudio.enabled && value >= threshold - 4;
                        return (
                          <div
                            key={segIdx}
                            className="rounded-sm transition-colors"
                            style={{
                              backgroundColor: lit ? mod.accent : 'rgba(255,255,255,0.08)',
                              boxShadow: lit ? `0 0 6px ${mod.accent}66` : undefined,
                            }}
                          />
                        );
                      })}
                    </div>

                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={1}
                      value={value}
                      aria-label={mod.title}
                      onChange={(e) =>
                        updateMaxxAudio({ [mod.key]: Number(e.target.value) }, false)
                      }
                      onPointerUp={() => scheduleMaxxAudioMidi(latestMaxxRef.current, true)}
                      className="w-full accent-[#38BDF8] cursor-pointer h-2"
                    />

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        {...getPressProps(`maxx_minus_${mod.key}`, () =>
                          updateMaxxAudio({ [mod.key]: Math.max(0, value - 5) }, true)
                        )}
                        className="flex-1 py-1.5 rounded-lg hardware-keycap-dark text-xs font-bold text-neutral-300 flex items-center justify-center"
                      >
                        -5%
                      </button>
                      <button
                        type="button"
                        {...getPressProps(`maxx_plus_${mod.key}`, () =>
                          updateMaxxAudio({ [mod.key]: Math.min(100, value + 5) }, true)
                        )}
                        className="flex-1 py-1.5 rounded-lg hardware-keycap-dark text-xs font-bold text-neutral-300 flex items-center justify-center"
                      >
                        +5%
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Input Trim & Output Level Trim */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="oled-subpanel rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-white uppercase">
                    {isAr ? 'Input Trim (مستوى الدخل)' : 'Input Trim'}
                  </span>
                  <span className="text-xs font-mono font-black text-sky-300">
                    {state.maxxAudio.inputTrimDb >= 0
                      ? `+${state.maxxAudio.inputTrimDb.toFixed(1)}`
                      : state.maxxAudio.inputTrimDb.toFixed(1)}{' '}
                    dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={state.maxxAudio.inputTrimDb}
                  aria-label="Input Trim"
                  onChange={(e) =>
                    updateMaxxAudio({ inputTrimDb: Number(e.target.value) }, false)
                  }
                  onPointerUp={() => scheduleMaxxAudioMidi(latestMaxxRef.current, true)}
                  className="w-full accent-sky-400 cursor-pointer h-2"
                />
              </div>

              <div className="oled-subpanel rounded-2xl p-3.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-white uppercase">
                    {isAr ? 'Output Level (مستوى الخرج النهائي)' : 'Output Level'}
                  </span>
                  <span className="text-xs font-mono font-black text-[#BAE6FD]">
                    {state.maxxAudio.outputDb >= 0
                      ? `+${state.maxxAudio.outputDb.toFixed(1)}`
                      : state.maxxAudio.outputDb.toFixed(1)}{' '}
                    dB
                  </span>
                </div>
                <input
                  type="range"
                  min={-12}
                  max={12}
                  step={0.5}
                  value={state.maxxAudio.outputDb}
                  aria-label="Output Level"
                  onChange={(e) =>
                    updateMaxxAudio({ outputDb: Number(e.target.value) }, false)
                  }
                  onPointerUp={() => scheduleMaxxAudioMidi(latestMaxxRef.current, true)}
                  className="w-full accent-[#38BDF8] cursor-pointer h-2"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== TAB 3: MIDI MIXER (6-Part CC#7 Volume, CC#10 Pan & Filter) ==================== */}
      {subTab === 'midi_mixer' && (
        <div className="space-y-3">
          <div className="retina-gold-card rounded-2xl p-4 space-y-4">
            {/* Header & Reset */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 shadow-[inset_0_1px_0_rgba(16,185,129,0.28)] flex items-center justify-center">
                  <Disc3 className="w-5 h-5 text-emerald-300" />
                </div>
                <div>
                  <h3 className="text-sm font-black tracking-wide text-white uppercase">
                    {isAr ? 'ميكسر طبقات الأورج الفوري (CC#7 / CC#10)' : 'Live Multi-Part MIDI Mixer (CC#7 / CC#10)'}
                  </h3>
                  <p className="text-[11px] text-neutral-400">
                    {isAr
                      ? 'متزامن لحظياً مع الأوامر الصوتية والنصية للمساعد الذكي'
                      : 'Synchronized live with AI Voice & Text Copilot commands'}
                  </p>
                </div>
              </div>

              <button
                type="button"
                {...getPressProps('reset_midi_mixer_tracks', () => {
                  resetAllMixerTracks();
                  showToast(isAr ? 'تمت إعادة ضبط جميع مستويات الميكسر والبان' : 'All mixer tracks & pan reset');
                })}
                className="px-3 py-1.5 rounded-xl hardware-keycap-dark text-xs font-black text-emerald-300 hover:text-white flex items-center gap-1.5"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{isAr ? 'إعادة ضبط الميكسر' : 'Reset Mixer'}</span>
              </button>
            </div>

            {/* 6 Mixer Track Strips */}
            <div dir="ltr" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              {(['upper1', 'upper2', 'upper3', 'lower', 'bass', 'rhythm'] as MixerTrackId[]).map((trackId) => {
                const tr = suiteState.tracks[trackId];
                const ch = getTrackMidiChannel(trackId);
                const volPct = Math.round((tr.volume / 127) * 100);
                const panDelta = tr.pan - 64;
                const panDisplay =
                  Math.abs(panDelta) <= 2
                    ? 'C'
                    : panDelta < 0
                      ? `L${Math.abs(panDelta)}`
                      : `R${panDelta}`;
                return (
                  <div
                    key={trackId}
                    className={`oled-subpanel rounded-2xl p-3 flex flex-col justify-between gap-2.5 ${
                      tr.muted ? 'opacity-70 ring-1 ring-rose-500/40' : 'ring-1 ring-white/5'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-1">
                      <div className="min-w-0">
                        <div className="text-xs font-black text-white truncate">
                          {isAr ? tr.labelAr : tr.labelEn}
                        </div>
                        <div className="text-[10px] font-mono text-[#7DD3FC]">CH {ch}</div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setMixerTrackMute(trackId, !tr.muted)}
                        className={`px-2 py-1 rounded-lg text-[10px] font-black flex items-center gap-1 transition-all ${
                          tr.muted
                            ? 'bg-rose-500/25 text-rose-300 ring-1 ring-rose-400/50'
                            : 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                        }`}
                      >
                        {tr.muted ? <VolumeX className="w-3 h-3" /> : <Volume2 className="w-3 h-3" />}
                        <span>{tr.muted ? 'MUTE' : 'ON'}</span>
                      </button>
                    </div>

                    {/* Volume Slider (CC#7) */}
                    <div className="space-y-1">
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-neutral-400">VOL CC#7</span>
                        <span className="font-black text-amber-300">
                          {tr.volume} ({volPct}%)
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={127}
                        step={1}
                        value={tr.volume}
                        aria-label={`${tr.labelEn} Volume`}
                        onChange={(e) => setMixerTrackVolume(trackId, Number(e.target.value))}
                        className="w-full accent-amber-400 cursor-pointer h-2"
                      />
                    </div>

                    {/* Pan Slider (CC#10) */}
                    <div className="space-y-1 pt-1 border-t border-white/5">
                      <div className="flex items-center justify-between text-[10px] font-mono">
                        <span className="text-neutral-400">PAN CC#10</span>
                        <span className="font-black text-sky-300">{panDisplay}</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={127}
                        step={1}
                        value={tr.pan}
                        aria-label={`${tr.labelEn} Pan`}
                        onChange={(e) => setMixerTrackPan(trackId, Number(e.target.value))}
                        className="w-full accent-sky-400 cursor-pointer h-1.5"
                      />
                      <div className="grid grid-cols-3 gap-1 pt-0.5">
                        <button
                          type="button"
                          onClick={() => setMixerTrackPan(trackId, 16)}
                          className="py-0.5 rounded bg-white/5 hover:bg-white/10 text-[9px] font-mono font-bold text-neutral-300"
                        >
                          L
                        </button>
                        <button
                          type="button"
                          onClick={() => setMixerTrackPan(trackId, 64)}
                          className="py-0.5 rounded bg-white/5 hover:bg-white/10 text-[9px] font-mono font-bold text-sky-300"
                        >
                          C
                        </button>
                        <button
                          type="button"
                          onClick={() => setMixerTrackPan(trackId, 111)}
                          className="py-0.5 rounded bg-white/5 hover:bg-white/10 text-[9px] font-mono font-bold text-neutral-300"
                        >
                          R
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Global Filter (CC#74 / CC#71) & Performance Parameters */}
            <div dir="ltr" className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
              <div className="oled-subpanel rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-white uppercase">
                    {isAr ? 'فلتر السطوع (Cutoff CC#74 & Resonance CC#71)' : 'Timbre Filter (CC#74 / CC#71)'}
                  </span>
                  <span className="text-[11px] font-mono font-black text-sky-300">
                    CUT {suiteState.cutoff} · RES {suiteState.resonance}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <div className="flex justify-between text-[10px] font-mono text-neutral-400 mb-1">
                      <span>Cutoff CC#74</span>
                      <span className="text-amber-300">{suiteState.cutoff}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={127}
                      value={suiteState.cutoff}
                      aria-label="Filter Cutoff"
                      onChange={(e) => setFilterCutoffAndResonance({ cutoff: Number(e.target.value) })}
                      className="w-full accent-amber-400 cursor-pointer h-1.5"
                    />
                  </div>
                  <div>
                    <div className="flex justify-between text-[10px] font-mono text-neutral-400 mb-1">
                      <span>Resonance CC#71</span>
                      <span className="text-sky-300">{suiteState.resonance}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={127}
                      value={suiteState.resonance}
                      aria-label="Filter Resonance"
                      onChange={(e) => setFilterCutoffAndResonance({ resonance: Number(e.target.value) })}
                      className="w-full accent-sky-400 cursor-pointer h-1.5"
                    />
                  </div>
                </div>
              </div>

              <div className="oled-subpanel rounded-2xl p-3.5 grid grid-cols-3 gap-2 items-center">
                <div className="bg-[#050507] rounded-xl p-2 text-center space-y-1">
                  <div className="text-[10px] font-bold text-neutral-400 uppercase">TRANSPOSE</div>
                  <div className="text-sm font-mono font-black text-amber-300">
                    {suiteState.transpose > 0 ? `+${suiteState.transpose}` : suiteState.transpose}
                  </div>
                  <div className="flex justify-center gap-1">
                    <button
                      type="button"
                      onClick={() => setGlobalTransposeValue(suiteState.transpose - 1)}
                      className="px-2 py-0.5 rounded bg-white/10 text-xs font-bold text-white"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      onClick={() => setGlobalTransposeValue(0)}
                      className="px-2 py-0.5 rounded bg-white/5 text-[10px] font-bold text-sky-300"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => setGlobalTransposeValue(suiteState.transpose + 1)}
                      className="px-2 py-0.5 rounded bg-white/10 text-xs font-bold text-white"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="bg-[#050507] rounded-xl p-2 text-center space-y-1">
                  <div className="text-[10px] font-bold text-neutral-400 uppercase">OCTAVE</div>
                  <div className="text-sm font-mono font-black text-sky-300">
                    {suiteState.octave > 0 ? `+${suiteState.octave}` : suiteState.octave}
                  </div>
                  <div className="flex justify-center gap-1">
                    <button
                      type="button"
                      onClick={() => setGlobalOctaveValue(suiteState.octave - 1)}
                      className="px-2 py-0.5 rounded bg-white/10 text-xs font-bold text-white"
                    >
                      -
                    </button>
                    <button
                      type="button"
                      onClick={() => setGlobalOctaveValue(0)}
                      className="px-2 py-0.5 rounded bg-white/5 text-[10px] font-bold text-sky-300"
                    >
                      0
                    </button>
                    <button
                      type="button"
                      onClick={() => setGlobalOctaveValue(suiteState.octave + 1)}
                      className="px-2 py-0.5 rounded bg-white/10 text-xs font-bold text-white"
                    >
                      +
                    </button>
                  </div>
                </div>

                <div className="bg-[#050507] rounded-xl p-2 text-center space-y-1">
                  <div className="text-[10px] font-bold text-neutral-400 uppercase">TEMPO</div>
                  <div className="text-sm font-mono font-black text-emerald-300">
                    {suiteState.tempoBpm} BPM
                  </div>
                  <div className="flex justify-center gap-1">
                    <button
                      type="button"
                      onClick={() => setTempoBpmValue(suiteState.tempoBpm - 5)}
                      className="px-2 py-0.5 rounded bg-white/10 text-xs font-bold text-white"
                    >
                      -5
                    </button>
                    <button
                      type="button"
                      onClick={() => setTempoBpmValue(suiteState.tempoBpm + 5)}
                      className="px-2 py-0.5 rounded bg-white/10 text-xs font-bold text-white"
                    >
                      +5
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
