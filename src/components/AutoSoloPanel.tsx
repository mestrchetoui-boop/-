import React, { useState, useEffect, useRef } from 'react';
import {
  AutoSoloPreset,
  PadIndividualColorId,
} from '../types';
import {
  autoSoloEngine,
  AutoSoloPlaybackState,
  DEFAULT_PURE_SOLO_CHANNEL,
} from '../services/autoSoloEngine';
import {
  formatEventsToNoteText,
  midiNoteToName,
  parseNoteSequenceText,
} from '../services/midiFileParser';
import {
  Play,
  Square,
  Repeat,
  Circle,
  Upload,
  Edit3,
  Trash2,
  Plus,
  Minus,
  ChevronDown,
  ChevronUp,
  X,
  Check,
  Music,
  Sliders,
  Volume2,
  AudioWaveform,
  Filter,
  Gauge,
  Lock,
  Unlock,
  Eraser,
} from 'lucide-react';
import { useScrollSafePress } from '../utils/useScrollSafePress';
import { midiEngine } from '../services/midiEngine';
import {
  SoloAudioRecord,
  listSoloAudioClips,
  saveSoloAudioClip,
  deleteSoloAudioClip,
} from '../services/soloAudioDb';
import {
  instrumentLoopEngine,
  InstrumentLoopPlaybackState,
} from '../services/instrumentLoopEngine';

interface AutoSoloPanelProps {
  lang: 'ar' | 'en';
  defaultPlayChannel?: number;
  onToast?: (msg: string) => void;
}

const AUTO_SOLO_STORAGE_KEY_V2 = 'korg_stage_auto_solos_v2';
const AUTO_SOLO_STORAGE_KEY_V1 = 'korg_stage_auto_solos_v1';
const SOLO_CHANNEL_STORAGE_KEY = 'korg_auto_solo_channel_v4_ch1';

const OCTAVE_OPTIONS: Array<{ value: -2 | -1 | 0 | 1 | 2; label: string }> = [
  { value: -2, label: '-2 OCT' },
  { value: -1, label: '-1 OCT' },
  { value: 0, label: '0' },
  { value: 1, label: '+1 OCT' },
  { value: 2, label: '+2 OCT' },
];

interface SoloColorStyle {
  id: PadIndividualColorId;
  swatch: string;
  idle: string;
  active: string;
  textIdle: string;
  textActive: string;
}

const SOLO_COLOR_STYLES: Record<PadIndividualColorId, SoloColorStyle> = {
  gold: {
    id: 'gold',
    swatch: 'bg-gradient-to-br from-[#BAE6FD] via-[#38BDF8] to-[#0284C7] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]',
    idle: 'hardware-keycap-gold',
    active: 'hardware-keycap-gold-active',
    textIdle: 'text-[#070B14]',
    textActive: 'text-[#070B14]',
  },
  cyan: {
    id: 'cyan',
    swatch: 'bg-[#38BDF8] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]',
    idle: 'bg-gradient-to-b from-[#0EA5E9] to-[#0284C7] shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_12px_rgba(0,0,0,0.65)]',
    active: 'bg-gradient-to-b from-[#BAE6FD] to-[#38BDF8] ring-1 ring-sky-200 shadow-[0_0_14px_rgba(56,189,248,0.45)]',
    textIdle: 'text-[#030712]',
    textActive: 'text-[#030712]',
  },
  emerald: {
    id: 'emerald',
    swatch: 'bg-[#10B981] shadow-[inset_0_1px_0_rgba(255,255,255,0.45)]',
    idle: 'bg-gradient-to-b from-[#10B981] to-[#059669] shadow-[inset_0_1px_0_rgba(255,255,255,0.28),0_4px_12px_rgba(0,0,0,0.65)]',
    active: 'bg-gradient-to-b from-[#A7F3D0] to-[#34D399] ring-1 ring-emerald-200 shadow-[0_0_14px_rgba(52,211,153,0.45)]',
    textIdle: 'text-[#022C22]',
    textActive: 'text-[#022C22]',
  },
  crimson: {
    id: 'crimson',
    swatch: 'bg-[#DC2626] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]',
    idle: 'bg-gradient-to-b from-[#DC2626] to-[#991B1B] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_12px_rgba(0,0,0,0.65)]',
    active: 'bg-gradient-to-b from-[#EF4444] to-[#DC2626] ring-1 ring-white/90 shadow-[0_0_14px_rgba(239,68,68,0.45)]',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
  purple: {
    id: 'purple',
    swatch: 'bg-[#9333EA] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]',
    idle: 'bg-gradient-to-b from-[#9333EA] to-[#6B21A8] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_12px_rgba(0,0,0,0.65)]',
    active: 'bg-gradient-to-b from-[#C084FC] to-[#9333EA] ring-1 ring-white/90 shadow-[0_0_14px_rgba(192,132,252,0.45)]',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
  amber: {
    id: 'amber',
    swatch: 'bg-[#E2E8F0] shadow-[inset_0_1px_0_rgba(255,255,255,0.5)]',
    idle: 'bg-gradient-to-b from-[#94A3B8] to-[#475569] shadow-[inset_0_1px_0_rgba(255,255,255,0.25),0_4px_12px_rgba(0,0,0,0.65)]',
    active: 'bg-gradient-to-b from-[#F8FAFC] to-[#BAE6FD] ring-1 ring-[#38BDF8] shadow-[0_0_14px_rgba(186,230,253,0.4)]',
    textIdle: 'text-[#070B14]',
    textActive: 'text-[#070B14]',
  },
  silver: {
    id: 'silver',
    swatch: 'bg-[#CBD5E1] shadow-[inset_0_1px_0_rgba(255,255,255,0.55)]',
    idle: 'bg-gradient-to-b from-[#CBD5E1] to-[#94A3B8] shadow-[inset_0_1px_0_rgba(255,255,255,0.35),0_4px_12px_rgba(0,0,0,0.65)]',
    active: 'bg-gradient-to-b from-[#F8FAFC] to-[#CBD5E1] ring-1 ring-white/90 shadow-[0_0_14px_rgba(255,255,255,0.35)]',
    textIdle: 'text-[#070B14]',
    textActive: 'text-[#070B14]',
  },
  magenta: {
    id: 'magenta',
    swatch: 'bg-[#DB2777] shadow-[inset_0_1px_0_rgba(255,255,255,0.35)]',
    idle: 'bg-gradient-to-b from-[#DB2777] to-[#9D174D] shadow-[inset_0_1px_0_rgba(255,255,255,0.22),0_4px_12px_rgba(0,0,0,0.65)]',
    active: 'bg-gradient-to-b from-[#F472B6] to-[#DB2777] ring-1 ring-white/90 shadow-[0_0_14px_rgba(244,114,182,0.45)]',
    textIdle: 'text-white',
    textActive: 'text-white',
  },
};

const QUICK_NOTE_CHIPS = [
  'C4', 'D4', 'Eb4', 'E4', 'F4', 'F#4', 'G4', 'Ab4', 'A4', 'Bb4', 'B4', 'C5', 'D5', 'R:0.5',
];

const BUILTIN_PRESET_IDS = new Set([
  'solo_bayati_d',
  'solo_hijaz_d',
  'solo_rast_c',
  'solo_kurd_d',
  'solo_saba_d',
  'solo_chaabi',
  'solo_nay_taqsim',
  'solo_arp_strings',
]);

const loadSavedSolos = (): AutoSoloPreset[] => {
  try {
    const rawV2 = localStorage.getItem(AUTO_SOLO_STORAGE_KEY_V2);
    if (rawV2) {
      const parsed = JSON.parse(rawV2);
      if (Array.isArray(parsed)) return parsed;
    }

    const rawV1 = localStorage.getItem(AUTO_SOLO_STORAGE_KEY_V1);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      if (Array.isArray(parsedV1)) {
        const userOnly = parsedV1.filter(
          (s: AutoSoloPreset) => s && !BUILTIN_PRESET_IDS.has(s.id)
        );
        localStorage.setItem(AUTO_SOLO_STORAGE_KEY_V2, JSON.stringify(userOnly));
        return userOnly;
      }
    }
  } catch (_) {}
  return [];
};

export const AutoSoloPanel: React.FC<AutoSoloPanelProps> = ({
  lang,
  onToast,
}) => {
  const isAr = lang === 'ar';
  const [selectedSoloChannel, setSelectedSoloChannel] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(SOLO_CHANNEL_STORAGE_KEY));
      if (Number.isFinite(saved) && saved >= 1 && saved <= 16) {
        return Math.round(saved);
      }
    } catch (_) {}
    return DEFAULT_PURE_SOLO_CHANNEL;
  });

  const [solos, setSolos] = useState<AutoSoloPreset[]>(loadSavedSolos);
  const [engineState, setEngineState] = useState<AutoSoloPlaybackState>(() =>
    autoSoloEngine.getState()
  );
  const [isExpanded, setIsExpanded] = useState<boolean>(true);

  const [editingSolo, setEditingSolo] = useState<AutoSoloPreset | null>(null);
  const [editNotesText, setEditNotesText] = useState<string>('');
  const [originalNotesText, setOriginalNotesText] = useState<string>('');
  const [isNewSoloModal, setIsNewSoloModal] = useState<boolean>(false);

  const [audioClips, setAudioClips] = useState<SoloAudioRecord[]>([]);
  const [loopState, setLoopState] = useState<InstrumentLoopPlaybackState>(() =>
    instrumentLoopEngine.getState()
  );
  const [isImportingAudio, setIsImportingAudio] = useState<boolean>(false);

  const audioFileInputRef = useRef<HTMLInputElement | null>(null);
  const { getPressProps } = useScrollSafePress();

  const [soloMidiInFlash, setSoloMidiInFlash] = useState<boolean>(false);
  const [soloRxInfo, setSoloRxInfo] = useState<string>('');
  const soloMidiInTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const unsub = autoSoloEngine.subscribe((next) => {
      setEngineState(next);
    });
    const unsubAudioLoop = instrumentLoopEngine.subscribe((next) => {
      setLoopState(next);
    });
    const unsubNotes = midiEngine.subscribeNotes((note, _vel, isNoteOn, ch) => {
      setSoloMidiInFlash(true);
      if (isNoteOn) {
        setSoloRxInfo(`${midiNoteToName(note)}${ch ? ` Ch${ch}` : ''}`);
      }
      if (soloMidiInTimerRef.current !== null) {
        clearTimeout(soloMidiInTimerRef.current);
      }
      soloMidiInTimerRef.current = window.setTimeout(() => {
        setSoloMidiInFlash(false);
      }, 180);
    });
    void listSoloAudioClips().then((items) => {
      setAudioClips(items);
    });
    return () => {
      unsub();
      unsubAudioLoop();
      unsubNotes();
      if (soloMidiInTimerRef.current !== null) {
        clearTimeout(soloMidiInTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      autoSoloEngine.stopSolo();
      instrumentLoopEngine.stop();
    };
  }, []);

  const persistSolos = (next: AutoSoloPreset[]) => {
    setSolos(next);
    try {
      localStorage.setItem(AUTO_SOLO_STORAGE_KEY_V2, JSON.stringify(next));
    } catch (_) {}
  };

  const notifyUser = (msg: string) => {
    if (onToast) onToast(msg);
  };

  const handleSoloChannelChange = (nextCh: number) => {
    const safeCh = Math.max(1, Math.min(16, Math.round(Number(nextCh) || DEFAULT_PURE_SOLO_CHANNEL)));
    autoSoloEngine.stopSolo();
    setSelectedSoloChannel(safeCh);
    try {
      localStorage.setItem(SOLO_CHANNEL_STORAGE_KEY, String(safeCh));
    } catch (_) {}
    notifyUser(
      isAr
        ? `قناة السولو الصافي: Ch ${safeCh} (تجاهل باقي القنوات · تشريق محمي)`
        : `Pure Solo Channel: Ch ${safeCh} (Other channels ignored · Scale preserved)`
    );
  };

  const handleSoloPadTrigger = (solo: AutoSoloPreset) => {
    if (engineState.isRecording) {
      notifyUser(isAr ? 'أوقف التسجيل أولاً' : 'Stop recording first');
      return;
    }

    if (engineState.isPlaying && engineState.activePresetId === solo.id) {
      autoSoloEngine.stopSolo();
      notifyUser(isAr ? `إيقاف: ${solo.name}` : `Stopped: ${solo.name}`);
      return;
    }

    autoSoloEngine.startSolo(solo, undefined, selectedSoloChannel);
    notifyUser(
      isAr
        ? `تشغيل السولو: ${solo.name} [Ch ${selectedSoloChannel}]`
        : `Playing Solo: ${solo.name} [Ch ${selectedSoloChannel}]`
    );
  };

  const handleStopAllSolo = () => {
    autoSoloEngine.stopSolo();
    instrumentLoopEngine.stop();
    notifyUser(isAr ? 'تم إيقاف السولو والتقسيمة' : 'Solo & Instrument Loop Stopped');
  };

  const handleToggleRecord = async () => {
    if (engineState.isRecording) {
      const recIndex = solos.filter((s) => s.category === 'recorded').length + 1;
      const defaultName = isAr ? `سولو مسجل #${recIndex}` : `Recorded Solo #${recIndex}`;
      const recorded = autoSoloEngine.stopRecording(defaultName);
      if (recorded) {
        persistSolos([recorded, ...solos]);
        const noteCount = recorded.events.filter((e) => e.type === 'note_on').length;
        const pbCount = recorded.events.filter((e) => e.type === 'pitch_bend').length;
        const fxCount = recorded.events.filter(
          (e) => e.type === 'cc' || e.type === 'program_change'
        ).length;
        notifyUser(
          isAr
            ? `تم حفظ سولو Ch ${recorded.channel} (${noteCount} نوتة · ${pbCount} بيتش · ${fxCount} صوت/تأثير)`
            : `Saved Ch ${recorded.channel} Solo (${noteCount} notes · ${pbCount} bends · ${fxCount} sound/FX)`
        );
      } else {
        notifyUser(
          isAr
            ? `لم تُلتقط نوتات على Ch ${selectedSoloChannel} — تأكد من العزف على قناة السولو`
            : `No solo MIDI events captured on Ch ${selectedSoloChannel}`
        );
      }
      return;
    }

    await autoSoloEngine.startRecording(engineState.bpm, selectedSoloChannel);
    const snap = midiEngine.getActiveSoundSnapshot(selectedSoloChannel);
    const snapLabel = snap ? (snap.soundName || `PC #${snap.pc}`) : '';
    notifyUser(
      isAr
        ? `تسجيل MIDI صافي على Ch ${selectedSoloChannel} فقط${engineState.lockRecordedSound ? ` (قفل الصوت: ${snapLabel || 'نشط'} 🔒)` : ' (صوت الأورج الحالي)'}...`
        : `Recording Pure Solo MIDI on Ch ${selectedSoloChannel}${engineState.lockRecordedSound ? ` (Sound Locked: ${snapLabel || 'ON'} 🔒)` : ' (Current Sound)'}...`
    );
  };

  const probeAudioDurationSec = async (blob: Blob): Promise<number> => {
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (Ctx) {
        const ctx = new Ctx();
        try {
          const arr = await blob.arrayBuffer();
          const decoded = await ctx.decodeAudioData(arr.slice(0));
          const dur = Number(decoded.duration) || 0;
          await ctx.close().catch(() => {});
          if (dur > 0) return dur;
        } catch {
          await ctx.close().catch(() => {});
        }
      }
    } catch {}

    return await new Promise<number>((resolve) => {
      const url = URL.createObjectURL(blob);
      const el = new Audio();
      const finish = (sec: number) => {
        URL.revokeObjectURL(url);
        resolve(Number.isFinite(sec) && sec > 0 ? sec : 0);
      };
      el.onloadedmetadata = () => finish(el.duration);
      el.onerror = () => finish(0);
      el.src = url;
    });
  };

  const handleImportInstrumentAudio = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const validExt = /\.(wav|mp3|m4a|ogg)$/i.test(file.name);
    const validMime = file.type.startsWith('audio/');
    if (!validExt && !validMime) {
      notifyUser(
        isAr
          ? 'يرجى اختيار ملف صوت آلة موسيقية فقط (WAV, MP3, M4A, OGG)'
          : 'Please select an audio file only (WAV, MP3, M4A, OGG)'
      );
      return;
    }

    setIsImportingAudio(true);
    try {
      const durationSec = await probeAudioDurationSec(file);
      if (durationSec <= 0) {
        throw new Error(isAr ? 'ملف صوت غير صالح' : 'Unreadable audio file');
      }
      const cleanName = file.name.replace(/\.[^.]+$/, '') || 'Instrument Loop';
      const colorPool: PadIndividualColorId[] = ['gold', 'cyan', 'emerald', 'amber'];
      const color = colorPool[audioClips.length % colorPool.length];
      const record: SoloAudioRecord = {
        id: `loop_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        name: cleanName,
        mimeType: file.type || 'audio/wav',
        size: file.size,
        blob: file,
        duration: Number(durationSec.toFixed(2)),
        startTime: 0,
        endTime: Number(durationSec.toFixed(2)),
        speed: loopState.speed || 1.0,
        color,
        addedAt: Date.now(),
      };
      await saveSoloAudioClip(record);
      const updated = await listSoloAudioClips();
      setAudioClips(updated);
      notifyUser(
        isAr
          ? `تم استيراد اللوب/التقسيمة: ${cleanName} (${durationSec.toFixed(1)} ث)`
          : `Imported Instrument Loop: ${cleanName} (${durationSec.toFixed(1)}s)`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyUser(isAr ? `تعذر استيراد الملف الصوتي (${msg})` : `Audio import failed (${msg})`);
    } finally {
      setIsImportingAudio(false);
    }
  };

  const handleTogglePlayAudioClip = async (clip: SoloAudioRecord) => {
    if (loopState.isPlaying && loopState.activeClipId === clip.id) {
      instrumentLoopEngine.stop();
      notifyUser(isAr ? `إيقاف: ${clip.name}` : `Stopped: ${clip.name}`);
      return;
    }
    try {
      await instrumentLoopEngine.playClip(clip.id, clip.name, clip.blob, {
        loop: loopState.loopEnabled,
        filterEnabled: loopState.filterEnabled,
        volume: loopState.volume,
        speed: loopState.speed,
      });
      notifyUser(
        isAr
          ? `تشغيل لوب الآلة: ${clip.name}${loopState.filterEnabled ? ' (عزل 110Hz ✓)' : ''}`
          : `Playing Audio Loop: ${clip.name}${loopState.filterEnabled ? ' (HPF 110Hz ✓)' : ''}`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notifyUser(isAr ? `تعذر تشغيل الصوت (${msg})` : `Playback error (${msg})`);
    }
  };

  const handleDeleteAudioClip = async (clip: SoloAudioRecord) => {
    if (loopState.isPlaying && loopState.activeClipId === clip.id) {
      instrumentLoopEngine.stop();
    }
    instrumentLoopEngine.evictCache(clip.id);
    await deleteSoloAudioClip(clip.id);
    setAudioClips((prev) => prev.filter((c) => c.id !== clip.id));
    notifyUser(isAr ? `تم حذف: ${clip.name}` : `Deleted: ${clip.name}`);
  };

  const openEditModal = (solo: AutoSoloPreset) => {
    const formatted = formatEventsToNoteText(solo.events);
    setEditingSolo({ ...solo });
    setEditNotesText(formatted);
    setOriginalNotesText(formatted);
    setIsNewSoloModal(false);
  };

  const openNewSoloModal = () => {
    const draftText = 'D4:0.5 E4:0.5 F4:0.5 G4:0.5 A4:1 D4:1';
    const parsed = parseNoteSequenceText(draftText);
    const fresh: AutoSoloPreset = {
      id: `solo_custom_${Date.now()}`,
      name: isAr ? 'سولو جديد' : 'Custom Solo',
      category: 'recorded',
      channel: selectedSoloChannel,
      bpm: engineState.bpm || 112,
      lengthBeats: parsed.lengthBeats,
      color: 'gold',
      events: parsed.events,
    };
    setEditingSolo(fresh);
    setEditNotesText(draftText);
    setOriginalNotesText(draftText);
    setIsNewSoloModal(true);
  };

  const handleSaveEditedSolo = () => {
    if (!editingSolo) return;
    const notesChanged = editNotesText.trim() !== originalNotesText.trim();
    let finalEvents = editingSolo.events;
    let finalLength = editingSolo.lengthBeats;

    if (notesChanged || finalEvents.length === 0) {
      const parsed = parseNoteSequenceText(editNotesText);
      if (parsed.events.length === 0) {
        notifyUser(
          isAr
            ? 'أدخل نوتة واحدة على الأقل مثل: D4:0.5 Eb4:0.5 F#4:1'
            : 'Enter at least one note like: D4:0.5 Eb4:0.5 F#4:1'
        );
        return;
      }
      finalEvents = parsed.events;
      finalLength = Math.max(0.5, parsed.lengthBeats);
    }

    const cleanChannel = Math.max(
      1,
      Math.min(16, Math.round(Number(editingSolo.channel) || selectedSoloChannel))
    );

    const cleaned: AutoSoloPreset = {
      ...editingSolo,
      name: editingSolo.name.trim() || (isAr ? 'سولو' : 'Solo'),
      channel: cleanChannel,
      bpm: Math.max(40, Math.min(240, Math.round(editingSolo.bpm || 112))),
      lengthBeats: Math.max(0.5, Number(finalLength) || 4),
      events: finalEvents,
    };

    const exists = solos.some((s) => s.id === cleaned.id);
    const nextList = exists
      ? solos.map((s) => (s.id === cleaned.id ? cleaned : s))
      : [cleaned, ...solos];

    persistSolos(nextList);
    setEditingSolo(null);
    setIsNewSoloModal(false);
    notifyUser(isAr ? `تم حفظ: ${cleaned.name}` : `Saved: ${cleaned.name}`);
  };

  const handleDeleteSolo = (soloId: string) => {
    if (engineState.isPlaying && engineState.activePresetId === soloId) {
      autoSoloEngine.stopSolo();
    }
    const remaining = solos.filter((s) => s.id !== soloId);
    persistSolos(remaining);
    setEditingSolo(null);
    notifyUser(isAr ? 'تم حذف السولو' : 'Solo Deleted');
  };

  const activeLoopPct =
    engineState.isPlaying && engineState.lengthBeats > 0
      ? Math.min(100, Math.round((engineState.progressBeat / engineState.lengthBeats) * 100))
      : 0;

  const octLabel =
    engineState.octaveShift > 0
      ? `+${engineState.octaveShift}`
      : String(engineState.octaveShift);

  const activeAudioLoopPct =
    loopState.isPlaying && loopState.durationSec > 0
      ? Math.min(100, Math.round((loopState.progressSec / loopState.durationSec) * 100))
      : 0;

  return (
    <div className="retina-gold-card rounded-2xl p-2.5 sm:p-3 space-y-2.5 antialiased tabular-nums touch-pan-y">
      {/* Hidden Android-WebView-safe Instrument WAV / Audio Loop file input */}
      <input
        ref={audioFileInputRef}
        type="file"
        accept=".wav,.mp3,.m4a,.ogg,audio/wav,audio/x-wav,audio/mpeg,audio/mp4,audio/ogg,audio/*"
        onChange={handleImportInstrumentAudio}
        className="sr-only"
      />

      {/* Top Pure MIDI Solo Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            {...getPressProps('solo_expand', () => setIsExpanded((prev) => !prev))}
            className="p-1.5 rounded-lg bg-[#050507] hover:bg-[#121218] shadow-[inset_0_1px_0_rgba(245,208,97,0.18)] text-[#F5D061] active-press touch-pan-y shrink-0"
            title={isAr ? 'طي / فتح مشغل السولو' : 'Toggle Solo MIDI Panel'}
          >
            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  engineState.isRecording
                    ? 'bg-rose-500 animate-pulse'
                    : engineState.isPlaying
                    ? 'bg-emerald-400 animate-pulse'
                    : 'bg-[#F5D061]/60'
                }`}
              />
              <h3 className="text-xs sm:text-sm font-black text-white tracking-wide truncate">
                {isAr
                  ? 'مسجّل ومشغّل السولو MIDI الصافي'
                  : 'Pure MIDI Solo Recorder & Player'}
              </h3>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-neutral-400 mt-0.5">
              <span className="text-emerald-400 font-bold">
                PURE MIDI · CH {selectedSoloChannel} · NOTE/PB/PC/FX · OCT {octLabel}
              </span>
              <span>•</span>
              <span className="text-[#F5D061]">
                {engineState.isPlaying
                  ? `${engineState.activePresetName} [Ch ${engineState.activeChannel}]${engineState.activeLockedSoundName ? ` 🔒 ${engineState.activeLockedSoundName}` : ''}`
                  : isAr
                  ? `تشريق محمي · بدون CC121`
                  : `Scale Safe · No CC121`}
              </span>
            </div>
          </div>
        </div>

        {/* Action Buttons: IN LED | SOLO CH | Record MIDI | Import WAV/Audio | STOP SOLO */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div
            dir="ltr"
            className={`flex items-center gap-1 rounded-xl px-2 py-1 transition-all duration-75 ${
              soloMidiInFlash
                ? 'bg-emerald-950/85 ring-1 ring-emerald-400/75 shadow-[0_0_8px_rgba(16,185,129,0.65)]'
                : 'bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
            }`}
            title={isAr ? 'إشارة MIDI IN الواردة' : 'MIDI IN Signal'}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                soloMidiInFlash ? 'bg-emerald-400 shadow-[0_0_8px_#34D399]' : 'bg-emerald-950'
              }`}
            />
            <span className={`text-[9px] font-mono font-black ${soloMidiInFlash ? 'text-emerald-300' : 'text-neutral-400'}`}>
              IN
            </span>
            {soloRxInfo && (
              <span className="text-[9px] font-mono font-bold text-emerald-400">{soloRxInfo}</span>
            )}
          </div>

          <div
            dir="ltr"
            className="flex items-center gap-1 bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.8)] rounded-xl px-2 py-1"
          >
            <span className="text-[10px] font-mono font-bold text-[#F5D061]">SOLO CH</span>
            <select
              value={String(selectedSoloChannel)}
              onChange={(e) => handleSoloChannelChange(Number(e.target.value))}
              className="bg-[#0B0B0E] text-white font-mono font-black text-[11px] px-1.5 py-0.5 rounded focus:outline-none focus:ring-1 focus:ring-[#F5D061]/60"
              title={
                isAr
                  ? 'اختر قناة السولو (Ch 1 Upper 1 افتراضياً · يتجاهل باقي القنوات)'
                  : 'Select Solo MIDI Channel (Ch 1 Upper 1 default · ignores other channels)'
              }
            >
              {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                <option key={ch} value={String(ch)} className="bg-[#0B0B0E] text-white">
                  Ch {ch} {ch === 1 ? (isAr ? '(Upper 1 افتراضي)' : '(Upper 1 Default)') : ''}
                </option>
              ))}
            </select>
          </div>

          <button
            type="button"
            {...getPressProps('solo_rec', () => {
              void handleToggleRecord();
            })}
            className={`px-2.5 py-1.5 rounded-xl font-black text-[11px] flex items-center gap-1.5 active-press touch-pan-y ${
              engineState.isRecording
                ? 'bg-rose-600 text-white ring-1 ring-rose-300 animate-pulse'
                : 'bg-[#0B0B0E] hover:bg-[#141418] text-rose-300 shadow-[inset_0_1px_0_rgba(244,63,94,0.22)]'
            }`}
          >
            <Circle className={`w-3 h-3 ${engineState.isRecording ? 'fill-white' : 'fill-rose-500 text-rose-500'}`} />
            <span>
              {engineState.isRecording
                ? isAr
                  ? `إيقاف وحفظ (${engineState.recordedNoteCount})`
                  : `Stop & Save (${engineState.recordedNoteCount})`
                : isAr
                ? 'تسجيل MIDI'
                : 'Record MIDI'}
            </span>
          </button>

          <button
            type="button"
            disabled={isImportingAudio}
            {...getPressProps(
              'solo_import_audio',
              () => audioFileInputRef.current?.click(),
              { deferToClick: true }
            )}
            title={
              isAr
                ? 'استيراد تقاسيم أو مقاطع آلات موسيقية (WAV, MP3, M4A, OGG)'
                : 'Import Instrument Audio Loops (WAV, MP3, M4A, OGG)'
            }
            className="px-2.5 py-1.5 rounded-xl bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] font-bold text-[11px] flex items-center gap-1 active-press touch-pan-y disabled:opacity-60"
          >
            <Upload className="w-3.5 h-3.5 text-[#38BDF8]" />
            <span>
              {isImportingAudio
                ? isAr
                  ? 'جاري الاستيراد...'
                  : 'Importing...'
                : isAr
                ? 'استيراد WAV / Audio'
                : 'Import WAV / Audio'}
            </span>
          </button>

          <button
            type="button"
            {...getPressProps('solo_stop', handleStopAllSolo)}
            className={`px-3 py-1.5 rounded-xl font-black text-xs flex items-center gap-1.5 active-press touch-pan-y ${
              engineState.isPlaying || loopState.isPlaying
                ? 'crystal-ruby-jewel text-white ring-1 ring-rose-400/70'
                : 'bg-[#1A0D10] hover:bg-[#2A1016] text-rose-200 shadow-[inset_0_1px_0_rgba(244,63,94,0.2)]'
            }`}
          >
            <Square className="w-3.5 h-3.5 fill-current" />
            <span>STOP SOLO</span>
          </button>
        </div>
      </div>

      {/* Live Recording Status Banner */}
      {engineState.isRecording && (
        <div className="bg-rose-950/60 ring-1 ring-rose-400/60 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-rose-100 font-bold">
            <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping" />
            <span>
              {isAr
                ? `تسجيل MIDI صافي على Ch ${engineState.recordChannel} فقط (Note / PitchBend / Bank+PC / Mod / Vol / Expr / Sustain / Rev / Cho)...`
                : `Recording Pure Solo MIDI on Ch ${engineState.recordChannel} only (Ignoring Ch 2..16 Bass/Drums)...`}
            </span>
          </div>
          <div className="font-mono text-[11px] text-[#BAE6FD] font-bold">
            Notes: {engineState.recordedNoteCount} · PB: {engineState.recordedBendCount} · FX/PC: {engineState.recordedFxCount}
          </div>
        </div>
      )}

      {isExpanded && (
        <div className="space-y-2.5 touch-pan-y">
          {/* Solo Settings Strip: Lock Recorded Sound Toggle | Loop | BPM | Octave | New MIDI */}
          <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.88)] rounded-xl p-2 flex flex-wrap items-center justify-between gap-2 touch-pan-y">
            {/* Lock Recorded Sound Toggle Button (Default OFF) */}
            <button
              type="button"
              role="switch"
              aria-checked={engineState.lockRecordedSound}
              {...getPressProps('solo_lock_sound', () => {
                const next = !engineState.lockRecordedSound;
                autoSoloEngine.setLockRecordedSound(next);
                notifyUser(
                  next
                    ? isAr
                      ? 'تم تفعيل قفل صوت السولو 🔒 (سيحفظ الصوت المسجّل فقط)'
                      : 'Solo Recorded Sound Lock ON 🔒'
                    : isAr
                    ? 'تم إيقاف قفل الصوت 🔓 (يعمل بالصوت الحالي للأورج)'
                    : 'Solo Sound Lock OFF 🔓 (Uses current keyboard sound)'
                );
              })}
              title={
                isAr
                  ? 'عند التفعيل: يحفظ السولو بيانات الصوت (MSB/LSB/PC) ويعزف به فقط حتى لو غيّرت الصوت على الأورج'
                  : 'When ON: locks recorded Bank MSB/LSB & Program Change so the solo keeps its recorded sound'
              }
              className={`min-h-[44px] px-3 py-1.5 rounded-xl font-black text-[11px] flex items-center gap-2 transition-all active-press touch-pan-y ${
                engineState.lockRecordedSound
                  ? 'bg-[#0B0B0E] ring-1 ring-[#F5D061]/80 text-[#F5D061] shadow-[0_0_12px_rgba(245,208,97,0.22)]'
                  : 'bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-white/85 hover:bg-[#13131A]'
              }`}
            >
              {engineState.lockRecordedSound ? (
                <Lock className="w-3.5 h-3.5 text-[#F5D061] shrink-0" />
              ) : (
                <Unlock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
              )}
              <span className="text-start leading-tight">
                {isAr
                  ? 'قفل صوت السولو (تثبيت الصوت المسجّل فقط)'
                  : 'Lock Recorded Sound'}
              </span>
              <span
                className={`px-2 py-0.5 rounded-md text-[9px] font-mono font-black shrink-0 ${
                  engineState.lockRecordedSound
                    ? 'bg-[#F5D061]/15 text-[#F5D061]'
                    : 'bg-black text-neutral-400'
                }`}
              >
                {engineState.lockRecordedSound
                  ? isAr ? 'مقفل' : 'ON'
                  : isAr ? 'تلقائي' : 'OFF'}
              </span>
            </button>

            {/* Loop Toggle */}
            <button
              type="button"
              {...getPressProps('solo_loop', () => autoSoloEngine.setLooping(!engineState.isLooping))}
              className={`min-h-[44px] px-2.5 py-1.5 rounded-lg font-black text-[11px] flex items-center gap-1.5 active-press touch-pan-y ${
                engineState.isLooping
                  ? 'hardware-keycap-gold-active text-[#0B0D12]'
                  : 'bg-[#0B0B0E] text-neutral-300 shadow-[inset_0_1px_0_rgba(245,208,97,0.14)]'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>
                {engineState.isLooping
                  ? isAr
                    ? 'Loop 🔁 مستمر'
                    : 'Loop 🔁 ON'
                  : isAr
                  ? 'مرة واحدة 1×'
                  : 'One-Shot 1×'}
              </span>
            </button>

            {/* MIDI BPM Slider */}
            <div dir="ltr" className="flex items-center gap-1.5 flex-1 min-w-[165px] max-w-xs">
              <Sliders className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
              <span className="text-[10px] font-mono font-bold text-[#BAE6FD] shrink-0">
                BPM
              </span>
              <button
                type="button"
                {...getPressProps('solo_bpm_dn', () => autoSoloEngine.setBpm(engineState.bpm - 2))}
                className="w-6 h-6 rounded bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] flex items-center justify-center active-press touch-pan-y"
              >
                <Minus className="w-3 h-3" />
              </button>
              <input
                type="range"
                min={40}
                max={240}
                value={engineState.bpm}
                onChange={(e) => autoSoloEngine.setBpm(Number(e.target.value))}
                className="flex-1 accent-[#38BDF8] h-1.5 cursor-pointer"
              />
              <button
                type="button"
                {...getPressProps('solo_bpm_up', () => autoSoloEngine.setBpm(engineState.bpm + 2))}
                className="w-6 h-6 rounded bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] flex items-center justify-center active-press touch-pan-y"
              >
                <Plus className="w-3 h-3" />
              </button>
              <span className="w-9 text-center font-mono font-black text-xs text-[#BAE6FD]">
                {engineState.bpm}
              </span>
            </div>

            {/* One-Touch Octave Shift Buttons (-2 OCT / -1 OCT / 0 / +1 OCT / +2 OCT) */}
            <div
              dir="ltr"
              className="flex items-center gap-1 bg-[#0B0B0E] shadow-[inset_0_2px_6px_rgba(0,0,0,0.8)] rounded-xl p-1"
              title={
                isAr
                  ? 'تحويل الأوكتاف الفوري (±12 / ±24 نصف تون بدون المساس بالبيتش باند أو التشريق)'
                  : 'Instant Octave Shift (±12 / ±24 semitones without affecting Pitch Bend or Scale)'
              }
            >
              <span className="text-[10px] font-mono font-bold text-neutral-400 px-1">OCT</span>
              {OCTAVE_OPTIONS.map((opt) => {
                const isSelected = engineState.octaveShift === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    {...getPressProps(`solo_oct_${opt.value}`, () =>
                      autoSoloEngine.setOctaveShift(opt.value)
                    )}
                    className={`px-2 py-1 rounded-lg font-mono font-black text-[10px] sm:text-[11px] active-press touch-pan-y transition-colors ${
                      isSelected
                        ? 'hardware-keycap-gold-active text-[#0B0D12]'
                        : 'bg-[#050507] hover:bg-[#141418] text-[#BAE6FD]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* New Custom MIDI Solo */}
            <button
              type="button"
              {...getPressProps('solo_new_midi', openNewSoloModal)}
              className="px-2 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] font-bold text-[10px] flex items-center gap-1 active-press touch-pan-y"
            >
              <Plus className="w-3 h-3" />
              <span>{isAr ? 'زر MIDI جديد' : 'New MIDI'}</span>
            </button>
          </div>

          {/* Live MIDI Progress Bar */}
          {engineState.isPlaying && (
            <div className="w-full h-1.5 rounded-full bg-[#0B0B0E] overflow-hidden shadow-[inset_0_1px_4px_rgba(0,0,0,0.9)]">
              <div
                className="h-full bg-gradient-to-r from-[#38BDF8] to-emerald-400 transition-all duration-75"
                style={{ width: `${activeLoopPct}%` }}
              />
            </div>
          )}

          {/* User Pure MIDI Solos Grid */}
          {solos.length > 0 ? (
            <div className="space-y-1.5 touch-pan-y">
              <div className="text-[11px] font-black text-[#F5D061] flex items-center gap-1.5">
                <Music className="w-3.5 h-3.5 text-[#F5D061]" />
                <span>{isAr ? 'صولوهاتك المسجلة / المستوردة (MIDI):' : 'Your Recorded / Imported MIDI Solos:'}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 touch-pan-y">
                {solos.map((solo) => {
                  const isActive =
                    engineState.isPlaying && engineState.activePresetId === solo.id;
                  const palette = SOLO_COLOR_STYLES[solo.color || 'gold'];
                  const ptrKey = `solo_pad_${solo.id}`;
                  const noteCount = solo.events.filter((e) => e.type === 'note_on').length;
                  const displayCh = solo.channel === 'all' ? selectedSoloChannel : solo.channel;
                  const isSoundLocked = Boolean(solo.lockedSound?.enabled);
                  const lockedLabel =
                    solo.lockedSound?.soundName ||
                    (solo.lockedSound ? `PC ${solo.lockedSound.pc}` : '');

                  return (
                    <div key={solo.id} className="relative group">
                      <button
                        type="button"
                        {...getPressProps(ptrKey, () => handleSoloPadTrigger(solo))}
                        className={`w-full min-h-[56px] rounded-xl px-2.5 py-2 flex flex-col items-center justify-center text-center active-press touch-pan-y ${
                          isActive ? palette.active : palette.idle
                        }`}
                      >
                        <span
                          className={`absolute top-1.5 start-1.5 w-2 h-2 rounded-full ${
                            isActive ? 'bg-emerald-400 animate-pulse shadow-[0_0_6px_#34D399]' : 'bg-[#0B0D12]/45'
                          }`}
                        />
                        <span
                          className={`font-black text-xs sm:text-sm truncate w-full px-3 leading-tight ${
                            isActive ? palette.textActive : palette.textIdle
                          }`}
                        >
                          {solo.name}
                        </span>
                        <span
                          className={`text-[9px] font-mono font-bold mt-0.5 opacity-85 truncate w-full px-1 ${
                            isActive ? palette.textActive : palette.textIdle
                          }`}
                        >
                          Ch {displayCh} · {solo.bpm} BPM · {noteCount}N
                          {isSoundLocked && lockedLabel ? ` · 🔒 ${lockedLabel}` : ''}
                        </span>
                      </button>

                      <button
                        type="button"
                        {...getPressProps(`solo_edit_${solo.id}`, () => openEditModal(solo), {
                          stopPropagation: true,
                        })}
                        title={isAr ? `تعديل ${solo.name}` : `Edit ${solo.name}`}
                        className="absolute top-1 end-1 p-1 rounded-md bg-[#050507]/85 hover:bg-[#14141A] shadow-[inset_0_1px_0_rgba(245,208,97,0.2)] text-[#F5D061] active-press touch-pan-y"
                      >
                        <Edit3 className="w-2.5 h-2.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : (
            <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-xl py-5 px-4 text-center space-y-1.5">
              <div className="text-xs sm:text-sm font-black text-[#F5D061]">
                {isAr
                  ? 'مسجّل السولو MIDI الصافي جاهز لعزفك'
                  : 'Pure MIDI Solo Recorder Ready'}
              </div>
              <p className="text-[11px] text-neutral-400">
                {isAr
                  ? `اضغط "تسجيل MIDI" للعزف على القناة Ch ${selectedSoloChannel} مع حفظ الصوت والتأثيرات والبيتش باند والتشريق بالكامل.`
                  : `Tap "Record MIDI" on Ch ${selectedSoloChannel} to capture notes, Pitch Bend, Bank/PC & FX cleanly.`}
              </p>
            </div>
          )}

          {/* Imported Instrument Audio Loops (WAV / MP3 / M4A / OGG) Section */}
          <div className="bg-[#050507] shadow-[inset_0_2px_12px_rgba(0,0,0,0.88)] rounded-xl p-2.5 space-y-2.5 touch-pan-y">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5">
              <div className="flex items-center gap-1.5">
                <AudioWaveform className="w-3.5 h-3.5 text-[#38BDF8]" />
                <span className="text-[11px] font-black text-[#BAE6FD]">
                  {isAr
                    ? 'التقاسيم والآلات الجاهزة (WAV / Audio Loops)'
                    : 'Ready Instrument Audio Loops (WAV / Audio)'}
                </span>
                <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-[#0B0B0E] text-emerald-400 font-bold">
                  Zero-Cross + 15ms Fade
                </span>
              </div>

              {/* Loop & Auto Solo Filter (~110Hz HPF) Quick Toggles */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  {...getPressProps('audio_loop_toggle', () =>
                    instrumentLoopEngine.setLoopEnabled(!loopState.loopEnabled)
                  )}
                  className={`px-2 py-1 rounded-lg font-black text-[10px] flex items-center gap-1 active-press touch-pan-y ${
                    loopState.loopEnabled
                      ? 'hardware-keycap-gold-active text-[#0B0D12]'
                      : 'bg-[#0B0B0E] text-neutral-300 shadow-[inset_0_1px_0_rgba(56,189,248,0.16)]'
                  }`}
                >
                  <Repeat className="w-3 h-3" />
                  <span>
                    {loopState.loopEnabled
                      ? isAr
                        ? 'Loop مستمر ✓'
                        : 'Loop ON ✓'
                      : isAr
                      ? 'مرة واحدة'
                      : '1× Once'}
                  </span>
                </button>

                <button
                  type="button"
                  {...getPressProps('audio_filter_toggle', () =>
                    instrumentLoopEngine.setFilterEnabled(!loopState.filterEnabled)
                  )}
                  title={
                    isAr
                      ? 'فلتر عزل الآلة تلقائياً (High-Pass ~110Hz لإزالة الطبل والبيز المنخفض)'
                      : 'Solo Instrument Filter (~110Hz High-Pass to clean drums/bass rumble)'
                  }
                  className={`px-2 py-1 rounded-lg font-black text-[10px] flex items-center gap-1 active-press touch-pan-y ${
                    loopState.filterEnabled
                      ? 'crystal-emerald-jewel-active text-[#022C22]'
                      : 'bg-[#0B0B0E] text-neutral-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
                  }`}
                >
                  <Filter className="w-3 h-3" />
                  <span>
                    {loopState.filterEnabled
                      ? isAr
                        ? 'فلتر عزل الآلة ~110Hz ✓'
                        : 'Solo Filter 110Hz ✓'
                      : isAr
                      ? 'الفلتر: معطّل'
                      : 'Filter: OFF'}
                  </span>
                </button>
              </div>
            </div>

            {/* Volume & Speed / Pitch Controls */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {/* Volume Slider */}
              <div
                dir="ltr"
                className="flex items-center gap-2 bg-[#0B0B0E] shadow-[inset_0_2px_6px_rgba(0,0,0,0.82)] rounded-lg px-2.5 py-1.5"
              >
                <Volume2 className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span className="text-[10px] font-mono font-bold text-[#BAE6FD] shrink-0">
                  {isAr ? 'الصوت' : 'VOL'}
                </span>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.02}
                  value={loopState.volume}
                  onChange={(e) => instrumentLoopEngine.setVolume(Number(e.target.value))}
                  className="flex-1 accent-[#38BDF8] h-1.5 cursor-pointer"
                />
                <span className="w-9 text-end font-mono font-black text-[11px] text-[#BAE6FD]">
                  {Math.round(loopState.volume * 100)}%
                </span>
              </div>

              {/* Speed / Pitch Slider */}
              <div
                dir="ltr"
                className="flex items-center gap-2 bg-[#0B0B0E] shadow-[inset_0_2px_6px_rgba(0,0,0,0.82)] rounded-lg px-2.5 py-1.5"
              >
                <Gauge className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="text-[10px] font-mono font-bold text-sky-300 shrink-0">
                  {isAr ? 'السرعة/الطبقة' : 'SPEED/PITCH'}
                </span>
                <input
                  type="range"
                  min={0.75}
                  max={1.25}
                  step={0.01}
                  value={loopState.speed}
                  onChange={(e) => instrumentLoopEngine.setSpeed(Number(e.target.value))}
                  className="flex-1 accent-[#38BDF8] h-1.5 cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => instrumentLoopEngine.setSpeed(1.0)}
                  title={isAr ? 'إرجاع السرعة الطبيعية 1.00x' : 'Reset 1.00x'}
                  className="px-1.5 py-0.5 rounded bg-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] font-mono font-black text-[10px] text-sky-300 hover:text-white"
                >
                  {loopState.speed.toFixed(2)}x
                </button>
              </div>
            </div>

            {/* Active Audio Loop Progress Bar */}
            {loopState.isPlaying && (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] font-mono text-emerald-300 px-0.5">
                  <span className="font-bold truncate">{loopState.activeClipName}</span>
                  <span>
                    {loopState.progressSec.toFixed(1)}s / {loopState.durationSec.toFixed(1)}s
                  </span>
                </div>
                <div className="w-full h-1.5 rounded-full bg-[#0B0B0E] overflow-hidden shadow-[inset_0_1px_4px_rgba(0,0,0,0.9)]">
                  <div
                    className="h-full bg-gradient-to-r from-emerald-400 to-[#38BDF8] transition-all duration-75"
                    style={{ width: `${activeAudioLoopPct}%` }}
                  />
                </div>
              </div>
            )}

            {/* Audio Clips Grid */}
            {audioClips.length > 0 ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 touch-pan-y">
                {audioClips.map((clip) => {
                  const isActive =
                    loopState.isPlaying && loopState.activeClipId === clip.id;
                  const palette = SOLO_COLOR_STYLES[clip.color || 'gold'];
                  return (
                    <div
                      key={clip.id}
                      className={`rounded-xl p-2 flex items-center justify-between gap-2 transition-all ${
                        isActive
                          ? 'bg-[#091812] ring-1 ring-emerald-400/75 shadow-[0_0_12px_rgba(16,185,129,0.25)]'
                          : 'bg-[#0B0B0E] hover:bg-[#12131A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_6px_14px_rgba(0,0,0,0.65)]'
                      }`}
                    >
                      <button
                        type="button"
                        {...getPressProps(`audio_play_${clip.id}`, () => {
                          void handleTogglePlayAudioClip(clip);
                        })}
                        className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 active-press touch-pan-y ${
                          isActive
                            ? 'crystal-ruby-jewel text-white'
                            : `${palette.idle} ${palette.textIdle}`
                        }`}
                        title={
                          isActive
                            ? isAr
                              ? 'إيقاف'
                              : 'Stop'
                            : isAr
                            ? 'تشغيل متكرر بدون تقطيع'
                            : 'Play Seamless Loop'
                        }
                      >
                        {isActive ? (
                          <Square className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current" />
                        )}
                      </button>

                      <div
                        className="min-w-0 flex-1 cursor-pointer"
                        onClick={() => void handleTogglePlayAudioClip(clip)}
                      >
                        <div className="flex items-center gap-1.5">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              isActive ? 'bg-emerald-400 animate-pulse' : 'bg-[#38BDF8]/60'
                            }`}
                          />
                          <span className="text-xs font-black text-[#F8FAFC] truncate">
                            {clip.name}
                          </span>
                        </div>
                        <div className="text-[10px] font-mono text-neutral-400 mt-0.5 flex items-center gap-1.5">
                          <span className="text-[#BAE6FD] font-bold">
                            {clip.duration.toFixed(1)}s
                          </span>
                          <span>•</span>
                          <span>WAV/LOOP</span>
                        </div>
                      </div>

                      <button
                        type="button"
                        {...getPressProps(`audio_del_${clip.id}`, () => {
                          void handleDeleteAudioClip(clip);
                        })}
                        title={isAr ? `حذف ${clip.name}` : `Delete ${clip.name}`}
                        className="p-1.5 rounded-lg bg-[#1A0D10] hover:bg-rose-950 shadow-[inset_0_1px_0_rgba(244,63,94,0.18)] text-rose-300 shrink-0 active-press touch-pan-y"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="text-center py-3 px-2 text-[11px] text-neutral-400 bg-[#0B0B0E] rounded-lg shadow-[inset_0_1px_4px_rgba(0,0,0,0.75)]">
                {isAr
                  ? 'اضغط "استيراد WAV / Audio" لإضافة تقاسيم ومقاطع الآلات (عود، قانون، كمنجة، ناي، زكرة) وتشغيلها بتكرار ناعم مع عزل تلقائي للآلة.'
                  : 'Tap "Import WAV / Audio" to add Oud, Qanun, Violin, Nay or Zokra loops with seamless crossfade looping and auto Solo Filter.'}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit / Create MIDI Solo Modal */}
      {editingSolo && (
        <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-3">
          <div className="bg-[#09090D] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_20px_50px_rgba(0,0,0,0.95)] rounded-2xl p-4 sm:p-5 max-w-lg w-full max-h-[92vh] overflow-y-auto touch-pan-y space-y-3.5">
            <div className="flex items-center justify-between pb-2">
              <h3 className="font-black text-[#BAE6FD] text-sm sm:text-base flex items-center gap-2">
                <Music className="w-4 h-4 text-[#38BDF8]" />
                <span>
                  {isNewSoloModal
                    ? isAr
                      ? 'سولو جديد'
                      : 'New Solo'
                    : isAr
                    ? 'تعديل السولو'
                    : 'Edit Solo'}
                </span>
              </h3>
              <button
                type="button"
                onClick={() => setEditingSolo(null)}
                className="text-neutral-400 hover:text-white p-1"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="text-neutral-300 font-bold block mb-1">
                  {isAr ? 'الاسم' : 'Name'}
                </label>
                <input
                  type="text"
                  value={editingSolo.name}
                  onChange={(e) => setEditingSolo({ ...editingSolo, name: e.target.value })}
                  className="w-full bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-3 py-2 text-white font-bold focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    Ch
                  </label>
                  <select
                    value={String(
                      editingSolo.channel === 'all' ? selectedSoloChannel : editingSolo.channel
                    )}
                    onChange={(e) =>
                      setEditingSolo({ ...editingSolo, channel: Number(e.target.value) })
                    }
                    className="w-full bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2 py-2 text-[#BAE6FD] font-mono font-bold focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                  >
                    {Array.from({ length: 16 }, (_, i) => i + 1).map((ch) => (
                      <option key={ch} value={String(ch)} className="bg-[#0B0B0E] text-white">
                        Ch {ch}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    BPM
                  </label>
                  <input
                    type="number"
                    min={40}
                    max={240}
                    value={editingSolo.bpm}
                    onChange={(e) =>
                      setEditingSolo({
                        ...editingSolo,
                        bpm: Math.max(40, Math.min(240, Number(e.target.value) || 112)),
                      })
                    }
                    className="w-full bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2.5 py-2 text-white font-mono focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                  />
                </div>

                <div>
                  <label className="text-neutral-300 font-bold block mb-1">
                    Beats
                  </label>
                  <input
                    type="number"
                    min={0.5}
                    max={256}
                    step={0.5}
                    value={editingSolo.lengthBeats}
                    onChange={(e) =>
                      setEditingSolo({
                        ...editingSolo,
                        lengthBeats: Math.max(0.5, Number(e.target.value) || 4),
                      })
                    }
                    className="w-full bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-2.5 py-2 text-white font-mono focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-neutral-200 font-bold text-xs">
                    {isAr ? 'الدرجات (Notes)' : 'Notes'}
                  </label>
                  <button
                    type="button"
                    onClick={() => setEditNotesText('')}
                    title={isAr ? 'تفريغ خانة الدرجات' : 'Clear Notes'}
                    className="px-2.5 py-1 rounded-lg bg-[#1A0D10] hover:bg-rose-950/90 border border-rose-500/30 text-rose-300 font-bold text-xs flex items-center gap-1 active:scale-95 transition-all cursor-pointer pointer-events-auto"
                  >
                    <Eraser className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                </div>

                <textarea
                  dir="ltr"
                  rows={3}
                  value={editNotesText}
                  onChange={(e) => setEditNotesText(e.target.value)}
                  placeholder="C4 D4 E4 F4 G4"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  data-no-drag="true"
                  data-no-taptic="true"
                  className="w-full bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg px-3 py-2 text-[#BAE6FD] font-mono text-xs focus:outline-none focus:ring-1 focus:ring-[#38BDF8] select-text resize-y"
                />

                <div dir="ltr" className="flex flex-wrap gap-1 mt-1.5">
                  {QUICK_NOTE_CHIPS.map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() =>
                        setEditNotesText((prev) => (prev.trim() ? `${prev.trim()} ${chip}` : chip))
                      }
                      className="px-2 py-0.5 rounded bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[10px] font-mono font-bold text-[#BAE6FD]"
                    >
                      +{chip}
                    </button>
                  ))}
                </div>
              </div>

              {/* Per-Solo Recorded Sound Lock Settings */}
              <div className="bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl p-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const fallbackSnap =
                        editingSolo.lockedSound ??
                        midiEngine.getActiveSoundSnapshot(
                          editingSolo.channel === 'all' ? selectedSoloChannel : editingSolo.channel
                        ) ?? {
                          channel: editingSolo.channel === 'all' ? selectedSoloChannel : editingSolo.channel,
                          msb: 0,
                          lsb: 0,
                          pc: 0,
                          routingMode: 'direct_channel' as const,
                        };
                      setEditingSolo({
                        ...editingSolo,
                        lockedSound: {
                          ...fallbackSnap,
                          enabled: !Boolean(editingSolo.lockedSound?.enabled),
                        },
                      });
                    }}
                    className={`min-h-[40px] px-3 py-1.5 rounded-lg text-xs font-black flex items-center gap-2 transition-colors ${
                      editingSolo.lockedSound?.enabled
                        ? 'bg-[#0B0B0E] ring-1 ring-[#F5D061]/80 text-[#F5D061]'
                        : 'bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-neutral-300'
                    }`}
                  >
                    {editingSolo.lockedSound?.enabled ? (
                      <Lock className="w-3.5 h-3.5 text-[#F5D061]" />
                    ) : (
                      <Unlock className="w-3.5 h-3.5 text-neutral-400" />
                    )}
                    <span>
                      {isAr
                        ? 'قفل صوت السولو (تثبيت الصوت المسجّل فقط)'
                        : 'Lock Recorded Sound'}
                    </span>
                  </button>

                  {editingSolo.lockedSound?.soundName && (
                    <span className="text-[10px] font-mono font-bold text-[#F5D061] px-2 py-0.5 rounded bg-[#0B0B0E]">
                      {editingSolo.lockedSound.soundName}
                    </span>
                  )}
                </div>

                {editingSolo.lockedSound?.enabled && (
                  <div dir="ltr" className="grid grid-cols-3 gap-2 pt-1">
                    <div>
                      <label className="text-[10px] font-mono text-neutral-400 block mb-0.5">
                        Bank MSB
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={127}
                        value={editingSolo.lockedSound.msb}
                        onChange={(e) =>
                          setEditingSolo({
                            ...editingSolo,
                            lockedSound: {
                              ...editingSolo.lockedSound!,
                              msb: Math.max(0, Math.min(127, Number(e.target.value) || 0)),
                            },
                          })
                        }
                        className="w-full bg-[#0B0B0E] shadow-[inset_0_2px_6px_rgba(0,0,0,0.8)] rounded-lg px-2 py-1 text-white font-mono text-xs focus:outline-none focus:ring-1 focus:ring-[#F5D061]/60"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-mono text-neutral-400 block mb-0.5">
                        Bank LSB
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={127}
                        value={editingSolo.lockedSound.lsb}
                        onChange={(e) =>
                          setEditingSolo({
                            ...editingSolo,
                            lockedSound: {
                              ...editingSolo.lockedSound!,
                              lsb: Math.max(0, Math.min(127, Number(e.target.value) || 0)),
                            },
                          })
                        }
                        className="w-full bg-[#0B0B0E] shadow-[inset_0_2px_6px_rgba(0,0,0,0.8)] rounded-lg px-2 py-1 text-white font-mono text-xs focus:outline-none focus:ring-1 focus:ring-[#F5D061]/60"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] font-mono text-neutral-400 block mb-0.5">
                        Program (PC)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={127}
                        value={editingSolo.lockedSound.pc}
                        onChange={(e) =>
                          setEditingSolo({
                            ...editingSolo,
                            lockedSound: {
                              ...editingSolo.lockedSound!,
                              pc: Math.max(0, Math.min(127, Number(e.target.value) || 0)),
                            },
                          })
                        }
                        className="w-full bg-[#0B0B0E] shadow-[inset_0_2px_6px_rgba(0,0,0,0.8)] rounded-lg px-2 py-1 text-white font-mono text-xs focus:outline-none focus:ring-1 focus:ring-[#F5D061]/60"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div>
                <label className="text-neutral-300 font-bold block mb-1.5">
                  {isAr ? 'لون الزر:' : 'Button Color:'}
                </label>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(SOLO_COLOR_STYLES) as PadIndividualColorId[]).map((cId) => {
                    const style = SOLO_COLOR_STYLES[cId];
                    const picked = (editingSolo.color || 'gold') === cId;
                    return (
                      <button
                        key={cId}
                        type="button"
                        onClick={() => setEditingSolo({ ...editingSolo, color: cId })}
                        className={`w-6 h-6 rounded-full ${style.swatch} ${
                          picked ? 'ring-2 ring-white scale-110' : 'opacity-75 hover:opacity-100'
                        }`}
                      />
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              {!isNewSoloModal ? (
                <button
                  type="button"
                  onClick={() => handleDeleteSolo(editingSolo.id)}
                  className="px-3 py-2 rounded-xl bg-rose-950/70 hover:bg-rose-900 shadow-[inset_0_1px_0_rgba(244,63,94,0.25)] text-rose-200 font-bold text-xs flex items-center gap-1"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{isAr ? 'حذف' : 'Delete'}</span>
                </button>
              ) : (
                <div />
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const parsed = parseNoteSequenceText(editNotesText);
                    if (parsed.events.length > 0) {
                      const testCh =
                        editingSolo.channel === 'all' ? selectedSoloChannel : editingSolo.channel;
                      autoSoloEngine.startSolo(
                        {
                          ...editingSolo,
                          channel: testCh,
                          events: parsed.events,
                          lengthBeats: parsed.lengthBeats,
                        },
                        undefined,
                        testCh
                      );
                    } else {
                      notifyUser(isAr ? 'أدخل نوتات موسيقية للتشغيل' : 'Enter notes to play');
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-[#050507] hover:bg-[#121218] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] font-bold text-xs flex items-center gap-1 active:scale-95 transition-all"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span>Play</span>
                </button>

                <button
                  type="button"
                  onClick={handleSaveEditedSolo}
                  className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-xs flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>{isAr ? 'حفظ' : 'Save'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
