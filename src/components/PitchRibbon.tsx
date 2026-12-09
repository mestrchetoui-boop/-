import React, { useState, useRef, useCallback, useEffect } from 'react';
import { midiEngine } from '../services/midiEngine';
import { audioEngine } from '../services/audioEngine';
import {
  PitchBendRangeSemitones,
  PITCH_BEND_RANGE_STORAGE_KEY,
  sendPitchBendSensitivityRpn,
} from '../services/korgExtraMidi';
import { PITCH_MOD_RESET_EVENT } from '../services/midiControlSuite';
import { Waves, MoveHorizontal, RotateCcw } from 'lucide-react';

interface PitchRibbonProps {
  channel?: number;
  lang: 'ar' | 'en';
  compact?: boolean;
}

type ReturnSpeedMode = 'fast' | 'medium' | 'slow';

const RETURN_SPEED_MS: Record<ReturnSpeedMode, number> = {
  fast: 75,
  medium: 170,
  slow: 340,
};

const PITCH_BEND_RANGES: PitchBendRangeSemitones[] = [2, 5, 12];

const clampValue = (v: number, min: number, max: number): number =>
  Math.max(min, Math.min(max, v));

const normalizedToRaw14 = (normalized: number): number => {
  const clamped = clampValue(normalized, -1, 1);
  if (clamped === 0) return 8192;
  return clamped > 0
    ? Math.min(16383, Math.round(8192 + clamped * 8191))
    : Math.max(0, Math.round(8192 + clamped * 8192));
};

export const PitchRibbon: React.FC<PitchRibbonProps> = ({ channel = 1, lang, compact = false }) => {
  const isAr = lang === 'ar';
  const [pitchBend, setPitchBend] = useState<number>(0); // -1.0 to +1.0
  const [modulation, setModulation] = useState<number>(0); // 0 to 127
  const [isPitchDragging, setIsPitchDragging] = useState<boolean>(false);
  const [isModDragging, setIsModDragging] = useState<boolean>(false);

  const [wheelMode, setWheelMode] = useState<'pitch' | 'ribbon'>(() => {
    try {
      const s = localStorage.getItem('korg_pitch_wheel_mode');
      return s === 'ribbon' ? 'ribbon' : 'pitch';
    } catch { return 'pitch'; }
  });

  const [pbRange, setPbRange] = useState<PitchBendRangeSemitones>(() => {
    try {
      const raw = Number(localStorage.getItem(PITCH_BEND_RANGE_STORAGE_KEY));
      return raw === 5 || raw === 12 ? raw : 2;
    } catch { return 2; }
  });

  const [returnSpeed, setReturnSpeed] = useState<ReturnSpeedMode>(() => {
    try {
      const s = localStorage.getItem('korg_pitch_return_speed');
      return s === 'medium' || s === 'slow' ? s : 'fast';
    } catch { return 'fast'; }
  });

  const [sendAllUpper, setSendAllUpper] = useState<boolean>(() => {
    try {
      const s = localStorage.getItem('korg_pitch_all_upper');
      return s !== null ? s === 'true' : true;
    } catch { return true; }
  });

  useEffect(() => {
    try { localStorage.setItem('korg_pitch_wheel_mode', wheelMode); } catch {}
  }, [wheelMode]);

  useEffect(() => {
    try { localStorage.setItem(PITCH_BEND_RANGE_STORAGE_KEY, String(pbRange)); } catch {}
  }, [pbRange]);

  useEffect(() => {
    try { localStorage.setItem('korg_pitch_return_speed', returnSpeed); } catch {}
  }, [returnSpeed]);

  useEffect(() => {
    try { localStorage.setItem('korg_pitch_all_upper', String(sendAllUpper)); } catch {}
  }, [sendAllUpper]);

  const pitchRef = useRef<HTMLDivElement>(null);
  const modRef = useRef<HTMLDivElement>(null);
  const lastPitchStepRef = useRef<number>(8192);
  const lastModStepRef = useRef<number>(0);
  const currentPitchRef = useRef<number>(0);
  const returnRafRef = useRef<number | null>(null);
  const activePitchPointerIdRef = useRef<number | null>(null);
  const wheelModeRef = useRef(wheelMode);
  const channelRef = useRef(channel);
  const sendAllUpperRef = useRef(sendAllUpper);
  const pbRangeRef = useRef(pbRange);

  wheelModeRef.current = wheelMode;
  channelRef.current = channel;
  sendAllUpperRef.current = sendAllUpper;
  pbRangeRef.current = pbRange;

  const cancelReturnAnim = useCallback(() => {
    if (returnRafRef.current !== null) {
      cancelAnimationFrame(returnRafRef.current);
      returnRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    const onExternalReset = () => {
      cancelReturnAnim();
      activePitchPointerIdRef.current = null;
      setIsPitchDragging(false);
      setIsModDragging(false);
      currentPitchRef.current = 0;
      setPitchBend(0);
      lastPitchStepRef.current = 8192;
      setModulation(0);
      lastModStepRef.current = 0;
    };
    window.addEventListener(PITCH_MOD_RESET_EVENT, onExternalReset);
    return () => {
      window.removeEventListener(PITCH_MOD_RESET_EVENT, onExternalReset);
      cancelReturnAnim();
      if (wheelModeRef.current === 'pitch' && currentPitchRef.current !== 0) {
        currentPitchRef.current = 0;
        lastPitchStepRef.current = 8192;
        midiEngine.sendPitchBend(0, channelRef.current, sendAllUpperRef.current, 8192);
        audioEngine.setPitchBend(0, pbRangeRef.current);
      }
    };
  }, [cancelReturnAnim]);

  const updatePitchFromClientX = useCallback((clientX: number, forceSend: boolean = false) => {
    if (!pitchRef.current) return;
    const rect = pitchRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = clampValue((clientX - rect.left) / rect.width, 0, 1);
    const normalized = ratio * 2 - 1;
    const raw14 = normalizedToRaw14(normalized);

    currentPitchRef.current = normalized;
    setPitchBend(normalized);
    audioEngine.setPitchBend(normalized, pbRange);

    if (forceSend || raw14 !== lastPitchStepRef.current) {
      lastPitchStepRef.current = raw14;
      midiEngine.sendPitchBend(normalized, channel, sendAllUpper, raw14);
    }
  }, [channel, sendAllUpper, pbRange]);

  const snapPitchToZero = useCallback(() => {
    cancelReturnAnim();
    currentPitchRef.current = 0;
    setPitchBend(0);
    lastPitchStepRef.current = 8192;
    midiEngine.sendPitchBend(0, channel, sendAllUpper, 8192);
    audioEngine.setPitchBend(0, pbRange);
  }, [cancelReturnAnim, channel, sendAllUpper, pbRange]);

  const releasePitch = useCallback(() => {
    activePitchPointerIdRef.current = null;
    setIsPitchDragging(false);
    if (wheelMode === 'ribbon') {
      return;
    }

    const durationMs = RETURN_SPEED_MS[returnSpeed];
    const startVal = currentPitchRef.current;
    if (durationMs <= 0 || normalizedToRaw14(startVal) === 8192) {
      snapPitchToZero();
      return;
    }

    cancelReturnAnim();
    const startTime = performance.now();
    const step = (now: number) => {
      const elapsed = now - startTime;
      const progress = Math.min(1, elapsed / durationMs);
      const remaining = Math.pow(1 - progress, 2.4);
      const nextVal = startVal * remaining;
      const nextRaw14 = normalizedToRaw14(nextVal);

      if (progress >= 1 || nextRaw14 === 8192) {
        snapPitchToZero();
        return;
      }

      currentPitchRef.current = nextVal;
      setPitchBend(nextVal);
      audioEngine.setPitchBend(nextVal, pbRange);
      if (nextRaw14 !== lastPitchStepRef.current) {
        lastPitchStepRef.current = nextRaw14;
        midiEngine.sendPitchBend(nextVal, channel, sendAllUpper, nextRaw14);
      }
      returnRafRef.current = requestAnimationFrame(step);
    };
    returnRafRef.current = requestAnimationFrame(step);
  }, [wheelMode, returnSpeed, snapPitchToZero, cancelReturnAnim, channel, sendAllUpper, pbRange]);

  const cycleReturnSpeed = () => {
    setReturnSpeed((prev) => (prev === 'fast' ? 'medium' : prev === 'medium' ? 'slow' : 'fast'));
  };

  const handleSelectPbRange = (nextRange: PitchBendRangeSemitones) => {
    setPbRange(nextRange);
    sendPitchBendSensitivityRpn(nextRange);
  };

  const updateModFromClientX = useCallback((clientX: number, forceSend: boolean = false) => {
    if (!modRef.current) return;
    const rect = modRef.current.getBoundingClientRect();
    if (rect.width <= 0) return;
    const relativeX = clientX - rect.left;
    const clampedX = Math.max(0, Math.min(rect.width, relativeX));
    const val = Math.round((clampedX / rect.width) * 127);

    setModulation(val);
    if (forceSend || val !== lastModStepRef.current) {
      lastModStepRef.current = val;
      midiEngine.sendModulation(val, channel, sendAllUpper);
    }
  }, [channel, sendAllUpper]);

  const returnSpeedLabel =
    returnSpeed === 'fast'
      ? (isAr ? 'الرجوع: سريع' : 'Return: Fast')
      : returnSpeed === 'medium'
      ? (isAr ? 'الرجوع: وسط' : 'Return: Med')
      : (isAr ? 'الرجوع: بطيء' : 'Return: Slow');

  const semitoneSteps = Array.from({ length: pbRange * 2 + 1 }, (_, i) => i - pbRange);
  const currentSemitones = pitchBend * pbRange;
  const currentRaw14 = normalizedToRaw14(pitchBend);

  return (
    <div dir="ltr" className={`w-full bg-gradient-to-b from-[#09090D] to-[#050507] rounded-[14px] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_10px_28px_rgba(0,0,0,0.82)] select-none ${compact ? 'px-2.5 py-2 space-y-1.5' : 'px-3.5 py-3 space-y-2.5'}`}>

      {/* 1. Upgraded Machined-Metal Crystal Pitch Bend / Ribbon Controller */}
      <div className={compact ? 'space-y-1' : 'space-y-2'}>
        <div className="flex flex-wrap items-center justify-between text-xs gap-1.5">
          <span className="font-bold text-[#BAE6FD] flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full ${currentRaw14 !== 8192 ? 'bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]' : 'bg-[#7DD3FC] shadow-[0_0_6px_rgba(56,189,248,0.65)]'}`} />
            <MoveHorizontal className="w-3.5 h-3.5" />
            <span>
              {wheelMode === 'ribbon'
                ? (isAr ? 'بيتش ريبون' : 'Ribbon')
                : (isAr ? 'بيتش بند' : 'Pitch Bend')}
            </span>
          </span>

          <div className="flex flex-wrap items-center gap-1.5">
            {/* Pitch Bend Range Selector (±2, ±5, ±12 semitones) via MIDI RPN */}
            <div
              dir="ltr"
              className="inline-flex items-center rounded-lg overflow-hidden bg-[#050507] text-[10px] font-mono font-black shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]"
            >
              <span className="px-1.5 py-0.5 text-slate-500">RNG</span>
              {PITCH_BEND_RANGES.map((rng) => (
                <button
                  key={rng}
                  type="button"
                  onClick={() => handleSelectPbRange(rng)}
                  className={`px-2 py-0.5 transition-colors ${
                    pbRange === rng
                      ? 'crystal-sapphire-jewel-active text-[#0B0D12]'
                      : 'text-slate-300 hover:text-white hover:bg-[#141418]'
                  }`}
                >
                  ±{rng}
                </button>
              ))}
            </div>

            {/* Spring / Ribbon Mode Toggle */}
            <div dir="ltr" className="inline-flex rounded-lg overflow-hidden bg-[#050507] text-[10px] font-mono font-black shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)]">
              <button
                type="button"
                onClick={() => {
                  setWheelMode('pitch');
                  snapPitchToZero();
                }}
                className={`px-2.5 py-0.5 transition-colors ${
                  wheelMode === 'pitch'
                    ? 'hardware-keycap-gold text-[#0B0D12]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Spring
              </button>
              <button
                type="button"
                onClick={() => setWheelMode('ribbon')}
                className={`px-2.5 py-0.5 transition-colors ${
                  wheelMode === 'ribbon'
                    ? 'crystal-sapphire-jewel-active text-[#0B0D12]'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Ribbon
              </button>
            </div>

            {/* Reset 0 button */}
            <button
              type="button"
              onClick={snapPitchToZero}
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-black flex items-center gap-1 active-press ${
                wheelMode === 'ribbon' || currentRaw14 !== 8192
                  ? 'bg-sky-500/20 hover:bg-sky-500/30 text-[#38BDF8] shadow-[0_0_10px_rgba(56,189,248,0.28)]'
                  : 'hardware-keycap-dark text-slate-300 hover:text-white'
              }`}
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>Reset 0</span>
            </button>

            {/* Return Speed Control (for Spring mode) */}
            <button
              type="button"
              onClick={cycleReturnSpeed}
              disabled={wheelMode === 'ribbon'}
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-all ${
                wheelMode === 'ribbon'
                  ? 'bg-[#050507] text-slate-600 cursor-not-allowed'
                  : returnSpeed === 'fast'
                  ? 'bg-[#0D0E14] text-[#38BDF8] shadow-sm'
                  : 'bg-[#38BDF8]/15 text-[#BAE6FD] shadow-sm'
              }`}
            >
              {returnSpeedLabel}
            </button>

            <button
              type="button"
              onClick={() => setSendAllUpper(!sendAllUpper)}
              className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold transition-all ${
                sendAllUpper
                  ? 'bg-[#38BDF8]/15 text-[#BAE6FD] shadow-sm'
                  : 'bg-[#0D0E14] text-neutral-400'
              }`}
            >
              {sendAllUpper ? 'ALL' : `Ch ${channel}`}
            </button>

            <span dir="ltr" className="font-mono text-[11px] font-black text-[#BAE6FD] bg-[#050507] px-2 py-0.5 rounded min-w-[66px] text-center shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] tabular-nums">
              {currentRaw14 === 8192 || Math.abs(currentSemitones) < 0.05
                ? '0.0 ST'
                : currentSemitones > 0
                ? `+${currentSemitones.toFixed(1)} ST`
                : `${currentSemitones.toFixed(1)} ST`}
            </span>
          </div>
        </div>

        {/* Machined-Metal Crystal Wheel Track with Illuminated Position Strip */}
        <div
          ref={pitchRef}
          dir="ltr"
          data-no-taptic="true"
          onPointerDown={(e) => {
            e.preventDefault();
            cancelReturnAnim();
            activePitchPointerIdRef.current = e.pointerId;
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
            setIsPitchDragging(true);
            updatePitchFromClientX(e.clientX, true);
          }}
          onPointerMove={(e) => {
            if (!isPitchDragging || activePitchPointerIdRef.current !== e.pointerId) return;
            e.preventDefault();
            updatePitchFromClientX(e.clientX, false);
          }}
          onPointerUp={(e) => {
            if (!isPitchDragging || activePitchPointerIdRef.current !== e.pointerId) return;
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
            releasePitch();
          }}
          onPointerCancel={(e) => {
            if (!isPitchDragging || activePitchPointerIdRef.current !== e.pointerId) return;
            releasePitch();
          }}
          className={`relative w-full ${compact ? 'h-14 sm:h-16' : 'h-28 sm:h-32'} oled-subpanel rounded-[12px] cursor-ew-resize overflow-hidden flex items-center touch-none`}
        >
          {/* Top Crystal-Glass Specular Reflection */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 via-white/[0.03] to-transparent z-10" />

          {/* Illuminated LED Track Bar from Center (0) to current deflection */}
          <div
            style={{
              left: pitchBend >= 0 ? '50%' : `${((pitchBend + 1) / 2) * 100}%`,
              width: `${Math.abs(pitchBend) * 50}%`,
            }}
            className={`absolute top-0 bottom-0 pointer-events-none ${
              wheelMode === 'ribbon'
                ? 'bg-gradient-to-r from-[#38BDF8]/30 via-[#0EA5E9]/20 to-[#38BDF8]/35'
                : 'bg-gradient-to-r from-[#BAE6FD]/22 via-[#38BDF8]/20 to-[#0284C7]/30'
            }`}
          />

          {/* Metallic Center Axis & Illuminated Horizontal Fiber Track */}
          <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] bg-gradient-to-r from-slate-800 via-[#38BDF8]/65 to-slate-800 pointer-events-none" />

          {/* Clear Semitone Step Tick Marks & Center (0) Marker */}
          <div className="absolute inset-0 pointer-events-none">
            {semitoneSteps.map((step) => {
              const pct = ((step + pbRange) / (pbRange * 2)) * 100;
              const isCenter = step === 0;
              const isEdge = Math.abs(step) === pbRange;
              const showLabel =
                isCenter ||
                isEdge ||
                (!compact && pbRange <= 5) ||
                (pbRange === 12 && step % (compact ? 6 : 3) === 0);

              return (
                <div
                  key={step}
                  style={{ left: `${pct}%` }}
                  className="absolute top-0 bottom-0 -translate-x-1/2 flex flex-col items-center justify-between py-0.5"
                >
                  <div
                    className={
                      isCenter
                        ? 'w-0.5 h-full bg-[#38BDF8]/80 shadow-[0_0_8px_rgba(56,189,248,0.65)]'
                        : isEdge
                        ? 'w-px h-full bg-slate-600/80'
                        : pbRange === 12 && step % 3 !== 0
                        ? `w-px ${compact ? 'h-1.5' : 'h-2.5'} bg-slate-700/80`
                        : `w-px ${compact ? 'h-2.5' : 'h-4'} bg-slate-500/80`
                    }
                  />
                  {showLabel && (
                    <span
                      className={`px-1 rounded font-mono leading-none ${compact ? 'text-[8px]' : 'text-[9px] sm:text-[10px]'} ${
                        isCenter
                          ? 'bg-[#050507] text-[#BAE6FD] font-black shadow-[0_0_8px_rgba(56,189,248,0.28)] py-0.5'
                          : 'bg-[#050507]/90 text-slate-400 font-bold'
                      }`}
                    >
                      {step > 0 ? `+${step}` : step}
                    </span>
                  )}
                </div>
              );
            })}
          </div>

          {/* Machined-Metal Knurled Wheel Thumb Barrel with Illuminated Position Strip */}
          <div
            style={{ left: `${((pitchBend + 1) / 2) * 100}%` }}
            className={`absolute ${compact ? 'top-1.5 bottom-1.5 w-11 sm:w-14 rounded-lg' : 'top-2 bottom-2 w-14 sm:w-16 rounded-xl'} -translate-x-1/2 z-20 flex items-center justify-center pointer-events-none hardware-wheel-knurl transition-shadow ${
              isPitchDragging
                ? 'ring-2 ring-[#38BDF8]/75 shadow-[0_0_20px_rgba(56,189,248,0.65),inset_0_1px_1px_rgba(255,255,255,0.4)]'
                : wheelMode === 'ribbon'
                ? 'ring-1 ring-[#38BDF8]/70 shadow-[0_0_18px_rgba(56,189,248,0.55),inset_0_1px_1px_rgba(255,255,255,0.35)]'
                : 'shadow-[0_4px_14px_rgba(0,0,0,0.85),inset_0_1px_1px_rgba(255,255,255,0.3)]'
            }`}
          >
            {/* Illuminated Center Position LED Needle */}
            <div
              className={`w-1.5 ${compact ? 'h-7' : 'h-12'} rounded-full ${
                wheelMode === 'ribbon'
                  ? 'bg-[#38BDF8] shadow-[0_0_12px_#38BDF8]'
                  : isPitchDragging
                  ? 'bg-[#BAE6FD] shadow-[0_0_12px_rgba(56,189,248,0.85)]'
                  : 'bg-[#7DD3FC] shadow-[0_0_8px_rgba(56,189,248,0.65)]'
              }`}
            />
          </div>

          {/* Floating Reset 0 inside Ribbon strip when deflected */}
          {wheelMode === 'ribbon' && currentRaw14 !== 8192 && (
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                snapPitchToZero();
              }}
              className="absolute top-2 right-2 z-30 px-2.5 py-1 rounded-lg bg-[#09090D]/95 hover:bg-[#141418] text-[#38BDF8] font-mono font-black text-[10px] shadow-[0_0_14px_rgba(56,189,248,0.35)] pointer-events-auto"
            >
              Reset 0
            </button>
          )}
        </div>
      </div>

      {/* 2. Machined-Metal Crystal Modulation Wheel (CC#1) */}
      <div className="space-y-1">
        <div className="flex items-center justify-between text-xs">
          <span className="font-bold text-[#38BDF8] flex items-center gap-1.5">
            <span className={`w-1.5 h-1.5 rounded-full ${modulation > 0 ? 'bg-[#38BDF8] shadow-[0_0_8px_#38BDF8]' : 'bg-slate-600'}`} />
            <Waves className="w-3.5 h-3.5" />
            <span>{isAr ? 'مودوليشن' : 'Modulation'}</span>
          </span>
          <span className="font-mono text-[11px] font-bold text-[#38BDF8] bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] px-1.5 py-0.5 rounded">
            {modulation} / 127
          </span>
        </div>

        <div
          ref={modRef}
          dir="ltr"
          data-no-taptic="true"
          onPointerDown={(e) => {
            e.preventDefault();
            try { e.currentTarget.setPointerCapture(e.pointerId); } catch (_) {}
            setIsModDragging(true);
            updateModFromClientX(e.clientX, true);
          }}
          onPointerMove={(e) => {
            if (!isModDragging) return;
            e.preventDefault();
            updateModFromClientX(e.clientX, false);
          }}
          onPointerUp={(e) => {
            if (!isModDragging) return;
            try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (_) {}
            setIsModDragging(false);
          }}
          onPointerCancel={() => {
            setIsModDragging(false);
          }}
          className="relative h-8 oled-subpanel rounded-[12px] cursor-ew-resize overflow-hidden flex items-center touch-none"
        >
          {/* Top Crystal-Glass Specular Reflection */}
          <div className="pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/15 to-transparent z-10" />

          {/* Illuminated Cyan Track Bar */}
          <div
            style={{ width: `${(modulation / 127) * 100}%` }}
            className="absolute left-0 top-0 bottom-0 bg-gradient-to-r from-[#0284C7]/30 to-[#38BDF8]/45 pointer-events-none"
          />

          {/* Knurled Metal Modulation Wheel */}
          <div
            style={{ left: `${(modulation / 127) * 100}%` }}
            className={`absolute top-0.5 bottom-0.5 w-8 -translate-x-1/2 rounded-md flex items-center justify-center pointer-events-none hardware-wheel-knurl ${
              isModDragging
                ? 'ring-2 ring-[#38BDF8]/75 led-glow-cyan'
                : 'shadow-[0_2px_8px_rgba(0,0,0,0.8)]'
            }`}
          >
            <div className="w-1 h-4 bg-[#38BDF8] rounded-full shadow-[0_0_8px_#38BDF8]" />
          </div>

          <div className="w-full flex justify-between px-3 text-[9px] font-mono text-neutral-400 pointer-events-none relative z-20">
            <span>0</span>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                setModulation(0);
                lastModStepRef.current = 0;
                midiEngine.sendModulation(0, channel, sendAllUpper);
              }}
              className="text-[10px] font-bold text-slate-300 hover:text-white bg-[#09090D]/90 px-2 rounded shadow-sm pointer-events-auto"
            >
              Reset
            </button>
            <span>MAX</span>
          </div>
        </div>
      </div>

    </div>
  );
};
