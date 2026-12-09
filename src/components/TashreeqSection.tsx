import React, { useState } from 'react';
import { NoteName, NoteTuning, MaqamPreset } from '../types';
import { NOTE_NAMES, NOTE_ARABIC_NAMES, MAQAMAT_PRESETS } from '../data/korgPresets';
import { midiEngine } from '../services/midiEngine';
import { audioEngine } from '../services/audioEngine';
import { sendYamahaScaleTuning, YamahaModelId, getYamahaModelSpec } from '../services/yamahaMidi';
import { getSmartModelSpec, loadSavedSmartModelId, sendSmartScaleTuning, SmartModelId } from '../services/protocolRouter';
import { isMaqamIndexUnlocked, canUseProFeature } from '../services/licenseService';
import { Sliders, RotateCcw, Play, Sparkles, Volume2, AlertTriangle, Send, Usb, Lock } from 'lucide-react';

interface TashreeqSectionProps {
  tunings: Record<NoteName, NoteTuning>;
  setTunings: React.Dispatch<React.SetStateAction<Record<NoteName, NoteTuning>>>;
  isPro: boolean;
  onRequirePro: (featureLabel?: string) => void;
  lang: 'ar' | 'en';
  activeBrand?: 'korg' | 'yamaha';
  yamahaModel?: YamahaModelId;
  smartModelId?: SmartModelId;
}

export const TashreeqSection: React.FC<TashreeqSectionProps> = ({
  tunings,
  setTunings,
  isPro,
  onRequirePro,
  lang,
  activeBrand = 'korg',
  yamahaModel = 'psr_a5000',
  smartModelId,
}) => {
  const isAr = lang === 'ar';

  const [selectedMaqamId, setSelectedMaqamId] = useState<string>('equal');
  const [selectedRoot, setSelectedRoot] = useState<NoteName>('D');
  const [sysexBlocked, setSysexBlocked] = useState<boolean>(
    () => midiEngine.hasConnectedOutput() && !midiEngine.isSysExEnabled()
  );
  const [statusToast, setStatusToast] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setStatusToast(msg);
    setTimeout(() => setStatusToast(null), 2600);
  };

  const buildTuningsFromNotes = (quarterNotes: NoteName[]): Record<NoteName, NoteTuning> => {
    const next: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach((n) => {
      const isTuned = quarterNotes.includes(n);
      next[n] = {
        note: n,
        nameAr: NOTE_ARABIC_NAMES[n].ar,
        nameEn: n,
        isQuarterTone: isTuned,
        cents: isTuned ? -50 : 0,
      };
    });
    return next;
  };

  const applyAndSendTunings = (next: Record<NoteName, NoteTuning>, label: string) => {
    setTunings(next);
    audioEngine.setTunings(next);
    const resolvedSmartId = smartModelId || loadSavedSmartModelId();
    const res = sendSmartScaleTuning(next, resolvedSmartId);
    const smartSpec = getSmartModelSpec(resolvedSmartId);
    setSysexBlocked(res.sysexBlocked);
    if (res.sysexBlocked) {
      showToast(
        isAr
          ? 'صلاحية SysEx محظورة! افتح التطبيق في متصفح يدعم Web MIDI مباشرة أو فعّل وضع Pitch-Bend.'
          : 'SysEx blocked by browser! Open directly in a Web MIDI browser or switch to Pitch-Bend mode.'
      );
    } else {
      showToast(
        activeBrand === 'yamaha'
          ? `${label} · ${getYamahaModelSpec(yamahaModel).shortLabel}`
          : `${label} · ${smartSpec.shortLabel}`
      );
    }
  };

  const handleSelectMaqam = (maqam: MaqamPreset) => {
    setSelectedMaqamId(maqam.id);
    setSelectedRoot(maqam.rootNote);
    const next = buildTuningsFromNotes(maqam.quarterNotes);
    applyAndSendTunings(
      next,
      isAr ? `تم تفعيل مقام: ${maqam.nameAr}` : `Activated: ${maqam.nameEn}`
    );
  };

  const handleToggleNote = (note: NoteName) => {
    if (!canUseProFeature('manual_tashreeq', isPro)) {
      onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Tuning');
      return;
    }
    setSelectedMaqamId('custom');
    const current = tunings[note];
    const nextIsQuarter = !current.isQuarterTone;
    const next: Record<NoteName, NoteTuning> = {
      ...tunings,
      [note]: {
        ...current,
        isQuarterTone: nextIsQuarter,
        cents: nextIsQuarter ? -50 : 0,
      },
    };
    applyAndSendTunings(
      next,
      nextIsQuarter
        ? (isAr ? `تشريق ${NOTE_ARABIC_NAMES[note].ar} (-50¢)` : `Tuned ${note} (-50¢)`)
        : (isAr ? `إلغاء تشريق ${NOTE_ARABIC_NAMES[note].ar} (0¢)` : `Reset ${note} (0¢)`)
    );
  };

  const handleReset = () => {
    setSelectedMaqamId('equal');
    const next = buildTuningsFromNotes([]);
    applyAndSendTunings(
      next,
      isAr ? 'تمت إعادة الضبط إلى السلم الطبيعي (Equal Temp)' : 'Reset to Natural Scale (Equal Temp)'
    );
  };

  const handleAudition = () => {
    audioEngine.setTunings(tunings);
    const rootOffset = NOTE_NAMES.indexOf(selectedRoot);
    audioEngine.playScaleAudition(60 + (rootOffset >= 0 ? rootOffset : 0));
  };

  const activeNotes = NOTE_NAMES.filter((n) => tunings[n]?.isQuarterTone);
  const whiteKeys = NOTE_NAMES.filter((n) => !n.includes('#'));
  const blackKeys: { note: NoteName; boundary: number }[] = [
    { note: 'C#', boundary: 1 },
    { note: 'D#', boundary: 2 },
    { note: 'F#', boundary: 4 },
    { note: 'G#', boundary: 5 },
    { note: 'A#', boundary: 6 },
  ];

  return (
    <div className="space-y-6">

      {/* Top Controls Card */}
      <div className="oled-metal-panel rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <Sliders className="w-5 h-5 text-[#38BDF8]" />
              <span>{isAr ? 'التشريق' : 'Quarter-Tone Scale Tuning'}</span>
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleAudition}
              className="px-3 py-1.5 rounded-lg hardware-keycap-gold text-[#0B0D12] text-xs font-black flex items-center gap-1.5 active-press"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{isAr ? 'سماع السلم' : 'Audition'}</span>
            </button>

            <button
              onClick={() => applyAndSendTunings(tunings, isAr ? 'تم إرسال التشريق الحالي للأورج' : 'Sent current tuning to keyboard')}
              className="px-3 py-1.5 rounded-lg crystal-sapphire-jewel text-sky-100 text-xs font-bold flex items-center gap-1.5 active-press"
            >
              <Send className="w-3.5 h-3.5" />
              <span>{isAr ? 'إرسال للأورج' : 'Send SysEx'}</span>
            </button>

            <button
              onClick={handleReset}
              className="px-3 py-1.5 rounded-lg hardware-keycap-dark text-neutral-200 text-xs font-bold flex items-center gap-1.5 active-press"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة ضبط (طبيعي)' : 'Reset (Natural)'}</span>
            </button>
          </div>
        </div>

        {/* Active Scale Summary */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.88)] rounded-xl px-3.5 py-2.5 text-xs">
          <div className="flex items-center gap-2">
            <Volume2 className="w-4 h-4 text-[#38BDF8] shrink-0" />
            <span className="text-neutral-400">{isAr ? 'النغمات المشرّقة حالياً:' : 'Active Quarter-Tones:'}</span>
            <span className="font-mono font-bold text-[#7DD3FC]">
              {activeNotes.length > 0
                ? activeNotes.map((n) => `${NOTE_ARABIC_NAMES[n].ar} (${n}) -50¢`).join(' · ')
                : (isAr ? 'سلم طبيعي (Equal Temperament - 0¢)' : 'Natural (Equal Temperament - 0¢)')}
            </span>
          </div>

          {statusToast && (
            <span className="text-emerald-300 font-bold text-xs">
              {statusToast}
            </span>
          )}
        </div>

        {sysexBlocked && (
          <div className="bg-red-950/50 shadow-[inset_0_1px_0_rgba(248,113,113,0.2)] rounded-lg p-3 text-xs text-red-100 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span>
                {isAr
                  ? 'صلاحية SysEx محظورة في المتصفح. افتح الرابط في متصفح يدعم Web MIDI ووافق على الصلاحية.'
                  : 'SysEx permission is blocked in this browser. Open in a Web MIDI browser and allow MIDI SysEx.'}
              </span>
            </div>
            <button
              onClick={async () => {
                const res = await midiEngine.initialize();
                setSysexBlocked(midiEngine.hasConnectedOutput() && !res.sysex);
              }}
              className="px-3 py-1.5 rounded-lg hardware-keycap-gold text-[#0B0D12] font-bold text-xs flex items-center gap-1 self-start shrink-0"
            >
              <Usb className="w-3.5 h-3.5" />
              <span>{isAr ? 'طلب صلاحية SysEx' : 'Allow SysEx'}</span>
            </button>
          </div>
        )}

        {/* Interactive 12-Note Quarter-Tone 8K Crystal Keys */}
        <div dir="ltr" data-no-taptic="true" className="relative h-48 sm:h-56 w-full select-none oled-subpanel rounded-xl p-2">
          {!isPro && (
            <button
              type="button"
              onClick={() => onRequirePro(isAr ? 'أزرار التشريق اليدوي المباشر' : 'Direct Manual Quarter-Tone Tuning')}
              className="absolute top-3 end-3 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#050507]/95 text-[#BAE6FD] text-[10px] font-black shadow-lg"
            >
              <Lock className="w-3 h-3" />
              <span>PRO</span>
            </button>
          )}
          <div className="flex h-full w-full gap-1">
            {whiteKeys.map((note) => {
              const isTuned = tunings[note]?.isQuarterTone;
              return (
                <button
                  key={note}
                  onClick={() => handleToggleNote(note)}
                  className={`flex-1 h-full rounded-b-lg flex flex-col justify-end pb-3 items-center active-press ${
                    !isPro
                      ? 'crystal-piano-blue opacity-70 text-white'
                      : isTuned
                      ? 'crystal-piano-gold text-[#0B0D12] led-glow-cyan'
                      : 'crystal-piano-blue text-white'
                  }`}
                >
                  {!isPro ? (
                    <Lock className="w-3 h-3 text-[#7DD3FC] mb-1" />
                  ) : isTuned ? (
                    <span className="px-1.5 py-0.5 rounded bg-[#050507] text-[#BAE6FD] text-[10px] font-mono font-black mb-1 shadow">
                      -50¢
                    </span>
                  ) : null}
                  <span className="font-black text-sm font-mono">{note}</span>
                  <span className="text-[11px] font-bold opacity-90">{NOTE_ARABIC_NAMES[note].ar}</span>
                </button>
              );
            })}
          </div>

          <div className="absolute inset-x-2 top-2 h-28 sm:h-32 pointer-events-none">
            {blackKeys.map((bk) => {
              const isTuned = tunings[bk.note]?.isQuarterTone;
              return (
                <button
                  key={bk.note}
                  onClick={() => handleToggleNote(bk.note)}
                  style={{ left: `${(bk.boundary / 7) * 100}%`, width: '9.5%' }}
                  className={`pointer-events-auto absolute top-0 -translate-x-1/2 h-full rounded-b-md flex flex-col justify-end pb-2 items-center z-10 active-press ${
                    !isPro
                      ? 'crystal-piano-obsidian text-neutral-400'
                      : isTuned
                      ? 'crystal-piano-gold text-[#0B0D12] led-glow-cyan'
                      : 'crystal-piano-obsidian hover:brightness-125 text-white'
                  }`}
                >
                  {!isPro ? (
                    <Lock className="w-2.5 h-2.5 text-[#7DD3FC] mb-0.5" />
                  ) : isTuned ? (
                    <span className="px-1 rounded bg-[#050507] text-[#BAE6FD] text-[9px] font-mono font-black mb-0.5">
                      -50
                    </span>
                  ) : null}
                  <span className="text-[10px] font-mono font-bold">{bk.note}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Maqamat Presets Grid */}
      <div className="oled-metal-panel rounded-2xl p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between pb-3">
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#38BDF8]" />
            <span>{isAr ? 'مكتبة المقامات الشرقية الجاهزة' : 'Oriental Maqamat Presets'}</span>
          </h3>
          <span className="text-xs text-neutral-400 font-mono">
            {MAQAMAT_PRESETS.length} {isAr ? 'مقام' : 'Maqams'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {MAQAMAT_PRESETS.map((maqam, idx) => {
            const isLocked = !isMaqamIndexUnlocked(idx, isPro);
            const isSelected = selectedMaqamId === maqam.id;
            return (
              <button
                key={maqam.id}
                onClick={() => {
                  if (isLocked) {
                    onRequirePro(isAr ? maqam.nameAr : maqam.nameEn);
                    return;
                  }
                  handleSelectMaqam(maqam);
                }}
                className={`relative text-start p-3.5 rounded-xl transition-all active:scale-[0.98] space-y-1.5 ${
                  isLocked
                    ? 'bg-[#09090D]/80 opacity-75 shadow-[inset_0_1px_0_rgba(255,255,255,0.03),0_4px_12px_rgba(0,0,0,0.7)]'
                    : isSelected
                    ? 'bg-[#38BDF8]/14 ring-1 ring-[#38BDF8]/70 shadow-[0_0_20px_rgba(56,189,248,0.22)]'
                    : 'bg-[#0C0D12] hover:bg-[#141620] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_6px_16px_rgba(0,0,0,0.75)]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-sm text-white flex items-center gap-1.5">
                    <span>{isAr ? maqam.nameAr : maqam.nameEn}</span>
                    {isLocked && (
                      <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#38BDF8]/15 text-[#BAE6FD] text-[9px] font-black">
                        <Lock className="w-2.5 h-2.5" />
                        PRO
                      </span>
                    )}
                  </span>
                  <span className="px-2 py-0.5 rounded bg-[#050507] text-[10px] font-mono text-[#7DD3FC] shrink-0 shadow-sm">
                    {maqam.quarterNotes.length > 0 ? maqam.quarterNotes.join(' + ') : '0¢'}
                  </span>
                </div>
                <div className="text-[10px] font-bold text-cyan-300">
                  {maqam.character}
                </div>
              </button>
            );
          })}
        </div>
      </div>

    </div>
  );
};
