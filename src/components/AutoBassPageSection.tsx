import React, { useState, useEffect, useRef } from 'react';
import {
  autoBassEngine,
  AutoBassState,
  clampSafeBassChannel,
  SAFE_BASS_CHANNELS,
} from '../services/autoBassEngine';
import {
  doumSensorEngine,
  DoumSensorState,
} from '../services/doumSensorEngine';
import {
  Activity,
  Square,
  Circle,
  Repeat,
  Plus,
  Minus,
  Zap,
  RotateCcw,
  Trash2,
  Compass,
  Mic,
  MicOff,
  CheckCircle2,
} from 'lucide-react';
import { AutoSoloPanel } from './AutoSoloPanel';
import { useScrollSafePress } from '../utils/useScrollSafePress';
import { midiEngine } from '../services/midiEngine';
import { midiNoteToName } from '../services/midiFileParser';

interface AutoBassPageSectionProps {
  lang: 'ar' | 'en';
  pipEnabled?: boolean;
  onTogglePip?: () => void;
}

export const AutoBassPageSection: React.FC<AutoBassPageSectionProps> = ({
  lang,
  pipEnabled = false,
  onTogglePip,
}) => {
  const isAr = lang === 'ar';
  const [bassState, setBassState] = useState<AutoBassState>(() => autoBassEngine.getState());
  const [toast, setToast] = useState<string | null>(null);
  const [syncFlash, setSyncFlash] = useState<boolean>(false);
  const [midiInFlash, setMidiInFlash] = useState<boolean>(false);
  const [lastMidiInInfo, setLastMidiInInfo] = useState<string>('');
  const [rxBytesCount, setRxBytesCount] = useState<number>(() => midiEngine.getRxStats().rxBytes);
  const [doumState, setDoumState] = useState<DoumSensorState>(() => doumSensorEngine.getState());

  const { getPressProps } = useScrollSafePress();
  const toastTimerRef = useRef<number | null>(null);
  const midiInFlashTimerRef = useRef<number | null>(null);

  useEffect(() => {
    midiEngine.refreshNativeMidiIn();
    const unsub = autoBassEngine.subscribe((next) => setBassState(next));
    const unsubDoum = doumSensorEngine.subscribe((next) => setDoumState(next));
    const triggerMidiInFlash = () => {
      setMidiInFlash(true);
      if (midiInFlashTimerRef.current !== null) {
        clearTimeout(midiInFlashTimerRef.current);
      }
      midiInFlashTimerRef.current = window.setTimeout(() => {
        setMidiInFlash(false);
      }, 220);
    };
    const unsubRx = midiEngine.subscribeRx((stats) => {
      setRxBytesCount(stats.rxBytes);
      if (stats.rxBytes > 0) {
        triggerMidiInFlash();
      }
    });
    const unsubNotes = midiEngine.subscribeNotes((note, _vel, isNoteOn, ch) => {
      triggerMidiInFlash();
      if (isNoteOn) {
        setLastMidiInInfo(`${midiNoteToName(note)}${ch ? ` Ch${ch}` : ''}`);
      }
    });
    return () => {
      unsub();
      unsubDoum();
      unsubRx();
      unsubNotes();
      doumSensorEngine.stop();
      if (midiInFlashTimerRef.current !== null) {
        clearTimeout(midiInFlashTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
      if (midiInFlashTimerRef.current !== null) clearTimeout(midiInFlashTimerRef.current);
    };
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current !== null) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2400);
  };

  const handleGlobalChannelChange = (nextCh: number) => {
    const safeCh = clampSafeBassChannel(nextCh);
    autoBassEngine.setChannel(safeCh);
    showToast(
      isAr
        ? `قناة الباز المستقلة: Ch ${safeCh} (Ch 1–4 و 16 محمية)`
        : `Independent Bass Channel: Ch ${safeCh} (Ch 1–4 & 16 untouched)`
    );
  };

  const handleOneTapCycle = async () => {
    const res = await autoBassEngine.handleOneTapCycle();
    if (res === 'recording_started') {
      showToast(
        isAr
          ? `🔴 جاري تسجيل ضربتك... اعزف الباز بيدك اليسرى ثم اضغط مجدداً للّوب على Ch ${bassState.channel}`
          : `🔴 Recording strike... Play left-hand bass on keyboard then tap again to loop on Ch ${bassState.channel}`
      );
    } else if (res === 'loop_started') {
      showToast(
        isAr
          ? `🔁 يعزف نفس ضربتك بالضبط (Ch ${bassState.channel})`
          : `🔁 Looping your exact groove live [Ch ${bassState.channel}]`
      );
    } else {
      showToast(
        isAr
          ? 'لم يتم التقاط أي نوتة — اعزف بيدك اليسرى على الأورج عبر MIDI In'
          : 'No notes captured — play left-hand bass on keyboard MIDI In'
      );
    }
  };

  const handleReplaySavedLoop = () => {
    if (!bassState.hasLoop) return;
    autoBassEngine.startLoopPlayback();
    showToast(
      isAr
        ? `🔁 تشغيل اللوب المسجل [Ch ${bassState.channel}]`
        : `🔁 Playing recorded bass loop [Ch ${bassState.channel}]`
    );
  };

  const handleSyncDum = () => {
    setSyncFlash(true);
    window.setTimeout(() => setSyncFlash(false), 140);
    autoBassEngine.syncToBeatOne();
    showToast(isAr ? 'SYNC: مطابقة ضربة الدم (Beat 1) فوراً' : 'SYNC: Aligned to Beat 1');
  };

  const handleStopBass = () => {
    autoBassEngine.stopBass(bassState.channel);
    showToast(
      isAr
        ? `تم إيقاف الباز (All Notes Off · Ch ${bassState.channel})`
        : `Bass Stopped (All Notes Off · Ch ${bassState.channel})`
    );
  };

  const formatDurationSec = (ms: number): string => {
    if (!ms || ms <= 0) return '0.0s';
    return `${(ms / 1000).toFixed(2)}s`;
  };

  return (
    <div className="space-y-3 select-none antialiased tabular-nums touch-pan-y">
      {/* 1. Top Header */}
      <div className="bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_28px_rgba(0,0,0,0.82)] rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl hardware-keycap-gold flex items-center justify-center shrink-0">
            <Activity className="w-5 h-5 text-[#0B0D12]" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-black text-[#BAE6FD] truncate">
              {isAr
                ? 'عازف الباز التفاعلي الحيّ (Live Bass Looper)'
                : 'Live Interactive Bass Looper'}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-neutral-400 mt-0.5">
              <span className="text-emerald-400 font-bold">
                DRIFT-FREE BEAT GRID · ZERO OVERLAP
              </span>
              <span>•</span>
              <span className="text-[#BAE6FD]">
                {isAr
                  ? `Ch ${bassState.channel} مستقلة (Ch 1–4 & 16 محمية)`
                  : `Independent Ch ${bassState.channel} (Ch 1–4 & 16 Protected)`}
              </span>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Recording Length Mode Selector */}
          <div
            dir="ltr"
            className="flex items-center gap-1 bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-xl p-1"
          >
            <span className="text-[10px] font-mono font-bold text-[#38BDF8] px-1">LEN</span>
            {(['free', 1, 2, 4] as const).map((mode) => (
              <button
                key={String(mode)}
                type="button"
                onClick={() => autoBassEngine.setRecordingLengthMode(mode)}
                className={`px-2 py-1 rounded-lg font-bold text-[10px] transition-all ${
                  bassState.recordingLengthMode === mode
                    ? 'hardware-keycap-gold text-[#0B0D12]'
                    : 'bg-[#0B0B0E] text-neutral-400 hover:text-white'
                }`}
              >
                {mode === 'free' ? (isAr ? 'حر' : 'Free') : `${mode} Bar`}
              </button>
            ))}
          </div>

          {/* Live Override Button */}
          <button
            type="button"
            onClick={() => autoBassEngine.setLiveOverride(!bassState.liveOverrideActive)}
            className={`px-3 py-1.5 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-all ${
              bassState.liveOverrideActive
                ? 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-400/70 shadow-[0_0_12px_rgba(245,158,11,0.22)]'
                : 'bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-neutral-300'
            }`}
            title={isAr ? 'عزف حي: كتم اللوب مؤقتاً والعزف بحرية دون مسحه' : 'Live Override: Mute loop temporarily and play freely'}
          >
            <span>{isAr ? '🎹 عزف حي (Live)' : '🎹 Live Override'}</span>
          </button>

          <div
            dir="ltr"
            className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 transition-all duration-75 ${
              midiInFlash
                ? 'bg-emerald-950/90 ring-1 ring-emerald-400 shadow-[0_0_12px_rgba(16,185,129,0.75)]'
                : 'bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]'
            }`}
          >
            <span
              className={`w-2.5 h-2.5 rounded-full transition-all duration-75 ${
                midiInFlash
                  ? 'bg-emerald-400 shadow-[0_0_10px_#34D399] scale-125'
                  : 'bg-emerald-950'
              }`}
            />
            <span
              className={`text-[10px] font-mono font-black tracking-wider ${
                midiInFlash ? 'text-emerald-300' : 'text-neutral-400'
              }`}
            >
              MIDI IN
            </span>
            <span
              className={`text-[10px] font-mono font-black px-1.5 py-0.5 rounded bg-black/50 ${
                rxBytesCount > 0
                  ? 'text-emerald-300'
                  : 'text-neutral-500'
              }`}
            >
              RX: {rxBytesCount}
            </span>
            {lastMidiInInfo && (
              <span className="text-[9px] font-mono font-bold text-emerald-400/90">
                {lastMidiInInfo}
              </span>
            )}
          </div>

          <div
            dir="ltr"
            className="flex items-center gap-1 bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-xl px-2.5 py-1.5"
          >
            {[1, 2, 3, 4].map((beat) => {
              const lit = bassState.isPlaying && bassState.beatNumber === beat;
              return (
                <div
                  key={beat}
                  className={`w-6 h-6 rounded-md font-mono font-black text-xs flex items-center justify-center transition-colors ${
                    lit
                      ? beat === 1
                        ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_10px_rgba(56,189,248,0.65)]'
                        : 'bg-emerald-400 text-[#0B0D12] shadow-[0_0_10px_rgba(52,211,153,0.55)]'
                      : 'bg-[#0D0E14] text-neutral-500'
                  }`}
                >
                  {beat}
                </div>
              );
            })}
          </div>

          {/* Independent Bass MIDI Channel Selector */}
          <div
            dir="ltr"
            className="flex items-center gap-1.5 bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] rounded-xl px-2 py-1"
          >
            <span className="text-[10px] font-mono font-bold text-[#38BDF8]">BASS CH</span>
            <select
              value={bassState.channel}
              onChange={(e) => handleGlobalChannelChange(Number(e.target.value))}
              className="bg-[#0B0B0E] text-[#BAE6FD] font-mono font-black text-xs px-1.5 py-1 rounded focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
            >
              {SAFE_BASS_CHANNELS.map((ch) => (
                <option key={ch} value={ch}>
                  Ch {ch} {ch === 5 ? (isAr ? '(افتراضي)' : '(Default)') : ''}
                </option>
              ))}
            </select>
          </div>

          {onTogglePip && (
            <button
              type="button"
              {...getPressProps('bass_pip_toggle', () => {
                const nextState = !pipEnabled;
                onTogglePip();
                showToast(
                  nextState
                    ? isAr
                      ? '📌 تم تفعيل النافذة العائمة للباز — ستظهر عند الانتقال للمسرح أو بقية الصفحات'
                      : '📌 Bass Floating PiP enabled — visible when switching pages'
                    : isAr
                    ? 'تم إيقاف النافذة العائمة للباز'
                    : 'Bass Floating PiP disabled'
                );
              })}
              className={`px-2.5 py-1.5 rounded-xl font-black text-[11px] flex items-center gap-1.5 active-press touch-pan-y transition-colors ${
                pipEnabled
                  ? 'hardware-keycap-gold-active text-[#0B0D12]'
                  : 'bg-[#0D0E14] hover:bg-[#161822] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD]'
              }`}
            >
              <span>{isAr ? (pipEnabled ? '📌 نافذة عائمة ✓' : '📌 نافذة عائمة') : (pipEnabled ? '📌 Floating PiP ✓' : '📌 Floating PiP')}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. ONE-TAP LIVE LOOP RECORDER + FOLLOW-ME DECK */}
      <div className="bg-gradient-to-b from-[#09090D] to-[#050507] backdrop-blur-md shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_28px_rgba(0,0,0,0.82)] rounded-2xl p-3 sm:p-4 space-y-3 touch-pan-y">
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch touch-pan-y">
          {/* Primary One-Tap Button */}
          <button
            type="button"
            {...getPressProps('one_tap_cycle', () => {
              void handleOneTapCycle();
            })}
            className={`md:col-span-6 min-h-[84px] rounded-2xl px-4 py-3 flex flex-col items-center justify-center text-center active-press touch-pan-y ${
              bassState.isRecording
                ? 'crystal-ruby-jewel-active text-white animate-pulse ring-2 ring-rose-400/80'
                : bassState.isPlaying
                ? 'crystal-emerald-jewel-active text-[#0B0D12] ring-2 ring-emerald-400/70'
                : 'hardware-keycap-gold text-[#0B0D12]'
            }`}
          >
            <div className="flex items-center gap-2 text-base sm:text-lg font-black tracking-wide">
              {bassState.isRecording ? (
                <>
                  <Repeat className="w-5 h-5 animate-spin" />
                  <span>
                    {isAr
                      ? '🔁 اضغط لتشغيل اللوب فوراً (يعزف نفس ضربتك)'
                      : '🔁 Tap to Loop Your Groove Now'}
                  </span>
                </>
              ) : bassState.isPlaying ? (
                <>
                  <Circle className="w-5 h-5 fill-rose-600 text-rose-600" />
                  <span>
                    {isAr
                      ? '🔄 تسجيل ميزان جديد فوري'
                      : '🔄 Record Fresh Groove Now'}
                  </span>
                </>
              ) : (
                <>
                  <Circle className="w-5 h-5 fill-rose-600 text-rose-600" />
                  <span>
                    {isAr ? '🔴 تسجيل الضرب (سجل ضربتك)' : '🔴 Record Bass Strike'}
                  </span>
                </>
              )}
            </div>

            <div className="text-[11px] font-mono font-black mt-1 opacity-90">
              {bassState.isRecording
                ? isAr
                  ? `يلتقط يدك اليسرى الآن · النوتات: ${bassState.recordedNoteCount} · الدرجة المرجعية: ${bassState.referenceRootName}`
                  : `Capturing left hand · Notes: ${bassState.recordedNoteCount} · Root: ${bassState.referenceRootName}`
                : bassState.isPlaying
                ? isAr
                  ? `يعزف نفس ضربتك الآن على Ch ${bassState.channel} (${bassState.loopNoteCount} نوتة · ${formatDurationSec(bassState.loopDurationMs)})`
                  : `Looping your phrase on Ch ${bassState.channel} (${bassState.loopNoteCount}N · ${formatDurationSec(bassState.loopDurationMs)})`
                : isAr
                ? `الضغطة 1: تسجيل عزفك الحي · الضغطة 2: لوب فوري بدون فجوة صمت`
                : `1st tap: record live bass · 2nd tap: instant gapless loop`}
            </div>
          </button>

          {/* SYNC (الدم) Button */}
          <button
            type="button"
            disabled={!bassState.hasLoop}
            {...getPressProps('sync_dum', handleSyncDum, { disabled: !bassState.hasLoop })}
            className={`md:col-span-3 min-h-[84px] rounded-2xl px-4 py-3 flex flex-col items-center justify-center text-center active-press touch-pan-y disabled:opacity-40 ${
              syncFlash
                ? 'crystal-sapphire-jewel-active text-[#000000]'
                : 'crystal-sapphire-jewel text-white'
            }`}
          >
            <div className="flex items-center gap-1.5 text-base sm:text-lg font-black">
              <Zap className="w-5 h-5 fill-current" />
              <span>{isAr ? 'SYNC (الدم)' : 'SYNC (BEAT 1)'}</span>
            </div>
            <div className="text-[10px] font-bold opacity-85 mt-0.5">
              {isAr ? 'إعادة اللوب من البداية فوراً' : 'Restart Loop at Beat 1'}
            </div>
          </button>

          {/* STOP BASS Button */}
          <button
            type="button"
            {...getPressProps('stop_bass', handleStopBass)}
            className={`md:col-span-3 min-h-[84px] rounded-2xl px-3 py-3 flex flex-col items-center justify-center text-center active-press touch-pan-y ${
              bassState.isPlaying || bassState.isRecording
                ? 'crystal-ruby-jewel text-white ring-1 ring-rose-400'
                : 'bg-[#1A0D10] hover:bg-[#2A1016] text-rose-200 shadow-[inset_0_1px_0_rgba(244,63,94,0.2)]'
            }`}
          >
            <Square className="w-5 h-5 fill-current mb-1" />
            <span className="text-sm font-black tracking-wide">STOP</span>
          </button>
        </div>

        {/* Loop Progress Bar */}
        {bassState.isPlaying && (
          <div className="w-full h-1.5 rounded-full bg-[#050507] overflow-hidden shadow-[inset_0_1px_3px_rgba(0,0,0,0.85)]">
            <div
              className="h-full bg-gradient-to-r from-[#38BDF8] to-emerald-400 transition-all duration-75"
              style={{ width: `${bassState.progressPct}%` }}
            />
          </div>
        )}

        {/* Secondary Row */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch pt-1 touch-pan-y">
          {/* FOLLOW-ME DECK WITH CAPTURING / LOCKED VISUAL INDICATORS */}
          <div className="md:col-span-6 bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-2xl p-2.5 flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              {...getPressProps('follow_me', () =>
                autoBassEngine.setFollowMeEnabled(!bassState.followMeEnabled)
              )}
              className={`px-3 py-2 rounded-xl font-black text-xs flex items-center gap-2 active-press touch-pan-y ${
                bassState.isCapturingNew
                  ? 'bg-rose-950/80 ring-1 ring-rose-500 text-rose-200 animate-pulse'
                  : bassState.followMeEnabled && bassState.isPlaying
                  ? 'bg-emerald-950/80 ring-1 ring-emerald-500 text-emerald-200 shadow-[0_0_10px_#10B981]'
                  : bassState.followMeEnabled
                  ? 'hardware-keycap-gold-active text-[#0B0D12]'
                  : 'bg-[#0D0E14] text-neutral-300 shadow-[inset_0_1px_0_rgba(56,189,248,0.16)]'
              }`}
            >
              <Compass className="w-4 h-4" />
              <span>
                {bassState.isCapturingNew
                  ? (isAr ? '🔴 يلتقط عزفك الجديد...' : '🔴 Capturing New Loop...')
                  : bassState.followMeEnabled && bassState.isPlaying
                  ? (isAr ? '🟢 اتبعني (مغلق ومفعل)' : '🟢 Follow-Me (Locked & Active)')
                  : isAr
                  ? `اتبعني: ${bassState.followMeEnabled ? 'مفعّل' : 'متوقف'}`
                  : `Follow-Me: ${bassState.followMeEnabled ? 'ON' : 'OFF'}`}
              </span>
            </button>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                {...getPressProps('follow_range', () =>
                  autoBassEngine.setFollowRange(
                    bassState.followRange === 'left_hand' ? 'all_keys' : 'left_hand'
                  )
                )}
                className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#14141A] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD] font-bold text-[10px] touch-pan-y"
              >
                {bassState.followRange === 'left_hand'
                  ? isAr
                    ? 'يد يسار (≤ C4)'
                    : 'Left Hand (≤ C4)'
                  : isAr
                  ? 'كل المفاتيح'
                  : 'All Keys'}
              </button>

              {bassState.transposeSemitones !== 0 && (
                <button
                  type="button"
                  {...getPressProps('reset_trp', () => autoBassEngine.resetTranspose())}
                  className="px-2 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#14141A] ring-1 ring-[#38BDF8]/40 text-[#38BDF8] font-mono font-black text-[10px] flex items-center gap-1 touch-pan-y"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>0</span>
                </button>
              )}
            </div>

            <div className="w-full flex items-center justify-between text-[11px] font-mono text-neutral-400 pt-2">
              <span>
                {isAr ? 'الدرجة الأصلية:' : 'Recorded Root:'}{' '}
                <strong className="text-[#BAE6FD]">{bassState.referenceRootName}</strong>
              </span>
              <span>
                {isAr ? 'الدرجة الحالية:' : 'Active Root:'}{' '}
                <strong className="text-emerald-400">
                  {bassState.activeRootName}
                  {bassState.transposeSemitones !== 0
                    ? ` (${bassState.transposeSemitones > 0 ? '+' : ''}${bassState.transposeSemitones} st)`
                    : ''}
                </strong>
              </span>
            </div>
          </div>

          {/* BPM Speed Control */}
          <div
            dir="ltr"
            className="md:col-span-4 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-2xl px-3 py-2 flex flex-col justify-center gap-2"
          >
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                {...getPressProps('bpm_dn', () => autoBassEngine.setBpm(bassState.bpm - 1))}
                className="w-10 h-9 rounded-xl bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.18),0_4px_10px_rgba(0,0,0,0.6)] text-[#BAE6FD] font-black text-sm flex items-center justify-center gap-0.5 active-press touch-pan-y"
              >
                <Minus className="w-3.5 h-3.5" />
                <span>1</span>
              </button>

              <div className="text-center">
                <div className="text-lg font-mono font-black text-[#BAE6FD] leading-none">
                  {bassState.bpm}
                </div>
                <div className="text-[9px] font-mono text-neutral-400 uppercase mt-0.5">
                  SPEED BPM
                </div>
              </div>

              <button
                type="button"
                {...getPressProps('bpm_up', () => autoBassEngine.setBpm(bassState.bpm + 1))}
                className="w-10 h-9 rounded-xl bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.18),0_4px_10px_rgba(0,0,0,0.6)] text-[#BAE6FD] font-black text-sm flex items-center justify-center gap-0.5 active-press touch-pan-y"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>1</span>
              </button>
            </div>
            <input
              type="range"
              min={40}
              max={240}
              value={bassState.bpm}
              onChange={(e) => autoBassEngine.setBpm(Number(e.target.value))}
              className="w-full accent-[#38BDF8] h-1.5 cursor-pointer"
            />
          </div>

          {/* Replay / Clear Loop */}
          <div className="md:col-span-2 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-2xl p-2 flex flex-col justify-center gap-1.5">
            <button
              type="button"
              disabled={!bassState.hasLoop || bassState.isPlaying || bassState.isRecording}
              {...getPressProps('play_loop', handleReplaySavedLoop, {
                disabled: !bassState.hasLoop || bassState.isPlaying || bassState.isRecording,
              })}
              className="w-full py-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-xs flex items-center justify-center gap-1.5 active-press touch-pan-y disabled:opacity-35"
            >
              <Repeat className="w-3.5 h-3.5" />
              <span>{isAr ? 'تشغيل اللوب' : 'Play Loop'}</span>
            </button>
            <button
              type="button"
              disabled={!bassState.hasLoop && !bassState.isRecording}
              {...getPressProps(
                'clear_loop',
                () => {
                  autoBassEngine.clearSavedLoop();
                  showToast(isAr ? 'تم مسح تسجيل الباز' : 'Cleared recorded bass loop');
                },
                { disabled: !bassState.hasLoop && !bassState.isRecording }
              )}
              className="w-full py-1.5 rounded-xl bg-[#0B0B0E] hover:bg-rose-950/60 shadow-[inset_0_1px_0_rgba(244,63,94,0.18)] text-rose-300 font-bold text-[11px] flex items-center justify-center gap-1 active-press touch-pan-y disabled:opacity-35"
            >
              <Trash2 className="w-3 h-3" />
              <span>{isAr ? 'مسح اللوب' : 'Clear'}</span>
            </button>
          </div>
        </div>

        {/* 3. Smart Auto-Stop Doum Sensor (كابتر الدوم الذكي مع الإيقاف التلقائي للرام) */}
        <div className="bg-[#050507] shadow-[inset_0_2px_12px_rgba(0,0,0,0.88)] rounded-2xl p-2.5 sm:p-3 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              {...getPressProps('doum_auto_sync', () => {
                if (doumState.status === 'listening') {
                  doumSensorEngine.stop();
                  showToast(
                    isAr
                      ? 'تم إيقاف كابتر الدوم يدوياً وتحرير الميكروفون'
                      : 'Doum sensor stopped manually (mic released)'
                  );
                } else {
                  void doumSensorEngine.start().then((ok) => {
                    if (ok) {
                      showToast(
                        isAr
                          ? 'جاري التقاط الدوم عبر فلتر 110Hz — اعزف 4 ضربات متتالية'
                          : 'Listening via 110Hz lowpass — play 4 steady doum beats'
                      );
                    }
                  });
                }
              })}
              className={`px-3.5 py-2.5 rounded-xl font-black text-xs sm:text-sm flex items-center gap-2 transition-all active-press touch-pan-y shadow-lg ${
                doumState.status === 'listening'
                  ? 'bg-gradient-to-b from-[#141418] to-[#000000] text-[#F5D061] ring-1 ring-[#F5D061]/80 shadow-[0_0_14px_rgba(245,208,97,0.22)]'
                  : 'bg-gradient-to-b from-[#141418] to-[#000000] hover:from-[#1B1C22] shadow-[inset_0_1px_0_rgba(245,208,97,0.22),0_8px_18px_rgba(0,0,0,0.75)] text-[#F5D061]'
              }`}
            >
              {doumState.status === 'listening' ? (
                <MicOff className="w-4 h-4 text-[#F5D061] shrink-0" />
              ) : (
                <Mic className="w-4 h-4 text-[#F5D061] shrink-0" />
              )}
              <span>
                {isAr ? 'كابتر الدوم (Auto-Sync)' : 'Doum Sensor (Auto-Sync)'}
              </span>
            </button>

            {/* Clear Status Indicator */}
            <div
              className={`px-3 py-2 rounded-xl text-xs font-black flex items-center gap-2 transition-all ${
                doumState.status === 'listening'
                  ? 'bg-[#0B0B0E] ring-1 ring-[#F5D061]/65 text-[#F5D061] animate-pulse'
                  : doumState.status === 'locked'
                  ? 'bg-emerald-950/60 ring-1 ring-emerald-400/75 text-emerald-300 shadow-[0_0_12px_rgba(52,211,153,0.28)]'
                  : doumState.status === 'error'
                  ? 'bg-rose-950/60 ring-1 ring-rose-500/60 text-rose-200'
                  : 'bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] text-neutral-400'
              }`}
            >
              {doumState.status === 'listening' ? (
                <>
                  <span className="w-2.5 h-2.5 rounded-full bg-[#F5D061] shadow-[0_0_8px_#F5D061] shrink-0" />
                  <span>
                    {isAr ? 'جاري التقاط الدوم...' : 'Capturing Doum...'}
                  </span>
                  <span dir="ltr" className="font-mono text-[10px] text-[#F5D061]/90">
                    ({doumState.detectedBeats}/{doumState.targetBeats})
                  </span>
                </>
              ) : doumState.status === 'locked' ? (
                <>
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    {isAr
                      ? 'تم قفل الدورة ✓ (الكابتر مغلق)'
                      : 'Cycle Locked ✓ (Sensor Closed)'}
                  </span>
                  {doumState.lockedBpm !== null && (
                    <span dir="ltr" className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-black/50 text-emerald-200">
                      {doumState.lockedBpm} BPM
                    </span>
                  )}
                </>
              ) : doumState.status === 'error' ? (
                <span>
                  {isAr
                    ? 'تعذر فتح الميكروفون — تحقق من الصلاحية'
                    : doumState.errorMessage || 'Microphone access error'}
                </span>
              ) : (
                <span>
                  {isAr
                    ? 'الكابتر متوقف (الميكروفون مغلق)'
                    : 'Sensor Off (Mic Closed)'}
                </span>
              )}
            </div>
          </div>

          {/* Compact Sensitivity Slider + Lowpass Signal Bar */}
          <div
            dir="ltr"
            className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(245,208,97,0.12)] rounded-xl px-3 py-1.5"
          >
            <div className="flex items-center gap-1.5 shrink-0">
              <span className="text-[10px] font-bold text-[#F5D061]">
                {isAr ? 'حساسية 110Hz' : '110Hz Sens'}
              </span>
              <span className="text-[10px] font-mono font-black text-white w-7 text-end">
                {doumState.sensitivity}%
              </span>
            </div>
            <input
              type="range"
              min={10}
              max={100}
              value={doumState.sensitivity}
              onChange={(e) => doumSensorEngine.setSensitivity(Number(e.target.value))}
              aria-label={isAr ? 'حساسية كابتر الدوم' : 'Doum Sensor Sensitivity'}
              className="w-28 sm:w-32 accent-[#F5D061] h-1.5 cursor-pointer"
            />
            <div className="w-16 h-2 rounded-full bg-[#000000] shadow-[inset_0_1px_4px_rgba(0,0,0,0.9)] overflow-hidden shrink-0">
              <div
                className={`h-full transition-all duration-75 ${
                  doumState.status === 'listening'
                    ? 'bg-gradient-to-r from-[#D4AF37] to-[#F5D061]'
                    : doumState.status === 'locked'
                    ? 'bg-emerald-400'
                    : 'bg-neutral-700'
                }`}
                style={{
                  width: `${
                    doumState.status === 'listening'
                      ? doumState.liveLevel
                      : doumState.status === 'locked'
                      ? 100
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        </div>
      </div>

      <AutoSoloPanel lang={lang} defaultPlayChannel={6} onToast={showToast} />

      {toast && (
        <div className="fixed bottom-16 start-1/2 -translate-x-1/2 z-50 bg-[#0B0B0E] ring-1 ring-[#38BDF8]/50 text-[#BAE6FD] px-4 py-2 rounded-xl text-xs font-black shadow-[0_14px_34px_rgba(0,0,0,0.9)] text-center max-w-md">
          {toast}
        </div>
      )}
    </div>
  );
};
