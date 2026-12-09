import React, { useState, useEffect, useRef } from 'react';
import {
  Activity,
  Mic,
  MicOff,
  Play,
  Pause,
  Square,
  Repeat,
  Circle,
  Zap,
  Minus,
  Plus,
  X,
  Pin,
  ExternalLink,
  GripVertical,
} from 'lucide-react';
import { AutoBassState, autoBassEngine } from '../services/autoBassEngine';

export interface KaraokePipStatus {
  hasTrack: boolean;
  trackName: string;
  isPlaying: boolean;
  isRecordingMix: boolean;
  recordingSeconds: number;
  currentTime: number;
  duration: number;
  vocalRemoverOn: boolean;
  isLoop: boolean;
  isVideo?: boolean;
  videoUrl?: string | null;
}

export interface KaraokePipActions {
  togglePlayPause: () => void;
  stop: () => void;
  toggleVocalRemover: () => void;
  toggleRecordMix: () => void;
}

interface FloatingPipWindowProps {
  lang: 'ar' | 'en';
  showBass: boolean;
  showKaraoke: boolean;
  bassState: AutoBassState;
  karaokeStatus: KaraokePipStatus;
  karaokeActionsRef: React.MutableRefObject<KaraokePipActions | null>;
  isMinimized: boolean;
  onToggleMinimize: (minimized: boolean) => void;
  onClosePip: () => void;
  onOpenBassPage: () => void;
  onOpenKaraokePage: () => void;
}

const MIN_WIDTH = 150;
const MIN_HEIGHT = 110;
const DRAG_THRESHOLD_PX = 4;

const formatTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const computeBodyScale = (width: number, height: number | null, hasDualTabs: boolean, hasVideo: boolean): number => {
  const baseW = 280;
  const headerH = 34;
  const dualTabsH = hasDualTabs ? 32 : 0;
  const baseBodyH = (hasVideo ? 260 : 158) + dualTabsH;
  const scaleW = width / baseW;
  if (height === null) {
    return Math.max(0.42, Math.min(1, scaleW));
  }
  const availBodyH = Math.max(40, height - headerH);
  const scaleH = availBodyH / baseBodyH;
  return Math.max(0.42, Math.min(1, scaleW, scaleH));
};

export const FloatingPipWindow: React.FC<FloatingPipWindowProps> = ({
  lang,
  showBass,
  showKaraoke,
  bassState,
  karaokeStatus,
  karaokeActionsRef,
  isMinimized,
  onToggleMinimize,
  onClosePip,
  onOpenBassPage,
  onOpenKaraokePage,
}) => {
  const isAr = lang === 'ar';
  const [selectedModule, setSelectedModule] = useState<'bass' | 'karaoke'>(() =>
    showBass ? 'bass' : 'karaoke'
  );

  const [pos, setPos] = useState<{ x: number; y: number }>({ x: 20, y: 100 });
  const [customWidth, setCustomWidth] = useState<number>(290);
  const [customHeight, setCustomHeight] = useState<number | null>(null);

  const posRef = useRef(pos);
  posRef.current = pos;

  const sizeRef = useRef<{ width: number; height: number | null }>({
    width: customWidth,
    height: customHeight,
  });
  sizeRef.current = { width: customWidth, height: customHeight };

  const containerRef = useRef<HTMLDivElement | null>(null);
  const bodyScaleRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const dragStateRef = useRef<{
    pointerId: number;
    startPosX: number;
    startPosY: number;
    startClientX: number;
    startClientY: number;
    active: boolean;
    lastX: number;
    lastY: number;
  } | null>(null);

  const suppressClickRef = useRef<boolean>(false);

  const resizeStateRef = useRef<{
    pointerId: number;
    edge: string;
    startClientX: number;
    startClientY: number;
    startWidth: number;
    startHeight: number;
    startPosX: number;
    startPosY: number;
    lastWidth: number;
    lastHeight: number;
    lastPosX: number;
    lastPosY: number;
  } | null>(null);

  useEffect(() => {
    if (showBass && !showKaraoke) {
      setSelectedModule('bass');
    } else if (!showBass && showKaraoke) {
      setSelectedModule('karaoke');
    }
  }, [showBass, showKaraoke]);

  useEffect(() => {
    if (showKaraoke && karaokeStatus.isRecordingMix) {
      setSelectedModule('karaoke');
    } else if (showBass && (bassState.isRecording || bassState.isPlaying)) {
      setSelectedModule('bass');
    }
  }, [showBass, showKaraoke, bassState.isRecording, bassState.isPlaying, karaokeStatus.isRecordingMix]);

  useEffect(() => {
    if (videoRef.current && karaokeStatus.videoUrl) {
      if (karaokeStatus.isPlaying) {
        videoRef.current.play().catch(() => {});
      } else {
        videoRef.current.pause();
      }
    }
  }, [karaokeStatus.isPlaying, karaokeStatus.videoUrl]);

  if (!showBass && !showKaraoke) {
    return null;
  }

  const activeModule: 'bass' | 'karaoke' =
    selectedModule === 'karaoke' && showKaraoke
      ? 'karaoke'
      : showBass
      ? 'bass'
      : 'karaoke';

  const anyRecording =
    (showBass && bassState.isRecording) ||
    (showKaraoke && karaokeStatus.isRecordingMix);
  const anyPlaying =
    (showBass && bassState.isPlaying) ||
    (showKaraoke && karaokeStatus.isPlaying);

  const hasDualTabs = showBass && showKaraoke;
  const hasVideo = Boolean(activeModule === 'karaoke' && karaokeStatus.isVideo && karaokeStatus.videoUrl);

  const applyBodyScaleToDom = (w: number, h: number | null) => {
    if (!bodyScaleRef.current) return;
    const s = computeBodyScale(w, h, hasDualTabs, hasVideo);
    if (s < 0.999) {
      bodyScaleRef.current.style.transform = `scale(${s})`;
      bodyScaleRef.current.style.transformOrigin = 'top left';
      bodyScaleRef.current.style.width = `${(100 / s).toFixed(3)}%`;
    } else {
      bodyScaleRef.current.style.transform = '';
      bodyScaleRef.current.style.transformOrigin = '';
      bodyScaleRef.current.style.width = '100%';
    }
  };

  // ---------------------------------------------------------------------------
  // 120Hz DIRECT GPU TRANSFORM DRAG (Header & empty spaces only, buttons bypassed)
  // ---------------------------------------------------------------------------
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (resizeStateRef.current) return;
    const target = e.target as HTMLElement;

    // 1. Interactive Elements Bypass:
    // If touched element is a button, slider (input, range), select, link, or clickable role,
    // do NOT run drag logic, do NOT call setPointerCapture. Let touch pass 100% directly for instant response!
    if (!isMinimized && target.closest('button, input, select, textarea, a, [role="button"], [data-no-drag="true"]')) {
      return;
    }
    if (target.closest('[data-resize-handle="true"]')) return;

    dragStateRef.current = {
      pointerId: e.pointerId,
      startPosX: posRef.current.x,
      startPosY: posRef.current.y,
      startClientX: e.clientX,
      startClientY: e.clientY,
      active: false,
      lastX: posRef.current.x,
      lastY: posRef.current.y,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !containerRef.current) return;

    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;

    if (!drag.active) {
      if (Math.hypot(dx, dy) <= DRAG_THRESHOLD_PX) return;
      drag.active = true;
      suppressClickRef.current = true;
      try {
        containerRef.current.setPointerCapture(e.pointerId);
      } catch {}
    }

    const w = isMinimized ? 56 : sizeRef.current.width;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const clampedX = Math.max(-w + 48, Math.min(vw - 48, drag.startPosX + dx));
    const clampedY = Math.max(0, Math.min(vh - 48, drag.startPosY + dy));

    drag.lastX = clampedX;
    drag.lastY = clampedY;
    containerRef.current.style.transform = `translate3d(${clampedX}px, ${clampedY}px, 0)`;
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragStateRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragStateRef.current = null;

    if (drag.active) {
      try {
        if (containerRef.current?.hasPointerCapture(e.pointerId)) {
          containerRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {}
      setPos({ x: Math.round(drag.lastX), y: Math.round(drag.lastY) });
      window.setTimeout(() => {
        suppressClickRef.current = false;
      }, 60);
    }
  };

  const handleClickCapture = (e: React.MouseEvent) => {
    if (suppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      suppressClickRef.current = false;
    }
  };

  // ---------------------------------------------------------------------------
  // 8-DIRECTION 120Hz DIRECT DOM EDGE & CORNER RESIZE (min 150px x 110px)
  // ---------------------------------------------------------------------------
  const handleResizePointerDown = (edge: string, e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    dragStateRef.current = null;

    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}

    const rect = containerRef.current?.getBoundingClientRect();
    const startW = rect?.width || sizeRef.current.width;
    const startH = rect?.height || sizeRef.current.height || 200;

    resizeStateRef.current = {
      pointerId: e.pointerId,
      edge,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startWidth: startW,
      startHeight: startH,
      startPosX: posRef.current.x,
      startPosY: posRef.current.y,
      lastWidth: startW,
      lastHeight: startH,
      lastPosX: posRef.current.x,
      lastPosY: posRef.current.y,
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeStateRef.current;
    if (!r || r.pointerId !== e.pointerId || !containerRef.current) return;
    e.stopPropagation();

    const dx = e.clientX - r.startClientX;
    const dy = e.clientY - r.startClientY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let nextW = r.startWidth;
    let nextH = r.startHeight;
    let nextX = r.startPosX;
    let nextY = r.startPosY;

    if (r.edge.includes('right')) {
      nextW = Math.max(MIN_WIDTH, Math.min(vw - r.startPosX - 4, r.startWidth + dx));
    }
    if (r.edge.includes('left')) {
      const candidateW = r.startWidth - dx;
      const clampedW = Math.max(MIN_WIDTH, Math.min(r.startPosX + r.startWidth - 4, candidateW));
      nextX = r.startPosX + (r.startWidth - clampedW);
      nextW = clampedW;
    }
    if (r.edge.includes('bottom')) {
      nextH = Math.max(MIN_HEIGHT, Math.min(vh - r.startPosY - 4, r.startHeight + dy));
    }
    if (r.edge.includes('top')) {
      const candidateH = r.startHeight - dy;
      const clampedH = Math.max(MIN_HEIGHT, Math.min(r.startPosY + r.startHeight - 4, candidateH));
      nextY = r.startPosY + (r.startHeight - clampedH);
      nextH = clampedH;
    }

    r.lastWidth = nextW;
    r.lastHeight = nextH;
    r.lastPosX = nextX;
    r.lastPosY = nextY;

    containerRef.current.style.width = `${nextW}px`;
    containerRef.current.style.height = `${nextH}px`;
    containerRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
    applyBodyScaleToDom(nextW, nextH);
  };

  const handleResizePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const r = resizeStateRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    resizeStateRef.current = null;

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    setCustomWidth(Math.round(r.lastWidth));
    setCustomHeight(Math.round(r.lastHeight));
    setPos({ x: Math.round(r.lastPosX), y: Math.round(r.lastPosY) });
  };

  const handleZoomIn = () => {
    setCustomWidth((w) => Math.min(Math.round(window.innerWidth * 0.9), Math.round(w * 1.15)));
    setCustomHeight((h) => (h !== null ? Math.min(Math.round(window.innerHeight * 0.85), Math.round(h * 1.15)) : null));
  };

  const handleZoomOut = () => {
    setCustomWidth((w) => Math.max(MIN_WIDTH, Math.round(w * 0.85)));
    setCustomHeight((h) => (h !== null ? Math.max(MIN_HEIGHT, Math.round(h * 0.85)) : null));
  };

  const scaleFactor = computeBodyScale(customWidth, customHeight, hasDualTabs, hasVideo);

  // ---------------------------------------------------------------------------
  // 1. MINIMIZED 56PX CIRCULAR BUBBLE MODE
  // ---------------------------------------------------------------------------
  if (isMinimized) {
    return (
      <div
        ref={containerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        onClickCapture={handleClickCapture}
        style={{
          position: 'fixed',
          left: 0,
          top: 0,
          transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
          zIndex: 9999,
          touchAction: 'none',
          userSelect: 'none',
          willChange: 'transform',
        }}
        className="cursor-grab active:cursor-grabbing"
      >
        <button
          type="button"
          onClick={() => onToggleMinimize(false)}
          aria-label={isAr ? 'فتح النافذة العائمة' : 'Open Floating PiP'}
          className="relative w-14 h-14 rounded-full bg-[#0A0C10]/95 backdrop-blur-xl border border-[#E2E8F0]/55 ring-1 ring-inset ring-[#94A3B8]/35 shadow-[0_8px_28px_rgba(0,0,0,0.85),0_0_18px_rgba(226,232,240,0.16)] flex items-center justify-center text-[#F1F5F9] hover:border-[#F8FAFC]/80 active:scale-95 transition-transform pointer-events-auto"
        >
          <span
            className={`absolute top-1 end-1 w-3.5 h-3.5 rounded-full shadow-[0_0_0_2px_#0A0C10] ${
              anyRecording
                ? 'bg-rose-500 animate-ping'
                : anyPlaying
                ? 'bg-emerald-400 animate-pulse'
                : 'bg-[#E2E8F0]'
            }`}
          />
          {activeModule === 'karaoke' ? (
            <Mic className="w-6 h-6 text-[#F1F5F9]" />
          ) : (
            <Activity className="w-6 h-6 text-[#F1F5F9]" />
          )}
          {anyRecording && (
            <span className="absolute -bottom-2 px-1 rounded bg-rose-950/90 shadow-[0_2px_8px_rgba(244,63,94,0.45)] text-[9px] font-mono font-black text-rose-200 tabular-nums">
              {showKaraoke && karaokeStatus.isRecordingMix
                ? formatTime(karaokeStatus.recordingSeconds)
                : 'REC'}
            </span>
          )}
        </button>
      </div>
    );
  }

  // ---------------------------------------------------------------------------
  // 2. EXPANDED DRAGGABLE PiP WINDOW WITH BRUSHED PLATINUM FRAME & 8-WAY RESIZE
  // ---------------------------------------------------------------------------
  return (
    <div
      ref={containerRef}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onClickCapture={handleClickCapture}
      style={{
        position: 'fixed',
        left: 0,
        top: 0,
        transform: `translate3d(${pos.x}px, ${pos.y}px, 0)`,
        zIndex: 9999,
        touchAction: 'none',
        userSelect: 'none',
        width: `${customWidth}px`,
        height: customHeight ? `${customHeight}px` : 'auto',
        willChange: 'transform',
      }}
      className="relative antialiased tabular-nums cursor-grab active:cursor-grabbing"
    >
      {/* 8-Direction Invisible 16px Edge & Corner Touch Resize Handles */}
      {/* Top Edge (16px) */}
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('top', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -top-2 left-4 right-4 h-4 cursor-ns-resize z-30"
      />
      {/* Bottom Edge (16px) */}
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('bottom', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -bottom-2 left-4 right-4 h-4 cursor-ns-resize z-30"
      />
      {/* Left Edge (16px) */}
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -left-2 top-4 bottom-4 w-4 cursor-ew-resize z-30"
      />
      {/* Right Edge (16px) */}
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -right-2 top-4 bottom-4 w-4 cursor-ew-resize z-30"
      />
      {/* 4 Corners */}
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('top-left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -top-2 -left-2 w-7 h-7 cursor-nwse-resize z-40"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('top-right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -top-2 -right-2 w-7 h-7 cursor-nesw-resize z-40"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('bottom-left', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -bottom-2 -left-2 w-7 h-7 cursor-nesw-resize z-40"
      />
      <div
        data-resize-handle="true"
        onPointerDown={(e) => handleResizePointerDown('bottom-right', e)}
        onPointerMove={handleResizePointerMove}
        onPointerUp={handleResizePointerUp}
        onPointerCancel={handleResizePointerUp}
        style={{ touchAction: 'none' }}
        className="absolute -bottom-2 -right-2 w-7 h-7 cursor-nwse-resize z-40 flex items-end justify-end p-2 text-[#E2E8F0]"
      >
        <svg viewBox="0 0 12 12" className="w-3 h-3 text-[#CBD5E1]/90">
          <path d="M11 3L3 11M11 7L7 11" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </div>

      {/* Luxury Brushed Platinum Inner Shell */}
      <div className="w-full h-full flex flex-col rounded-3xl bg-[#0A0C10]/96 backdrop-blur-xl border border-[#E2E8F0]/55 ring-1 ring-inset ring-[#94A3B8]/35 shadow-[0_0_28px_rgba(226,232,240,0.14),0_20px_60px_rgba(0,0,0,0.95)] overflow-hidden">
        {/* Top Header Bar */}
        <div className="bg-gradient-to-r from-[#131720] via-[#0A0C10] to-[#0E1117] border-b border-[#E2E8F0]/15 px-2 py-1.5 flex items-center justify-between gap-1 z-20 relative shrink-0">
          <div className="flex items-center gap-1 min-w-0 flex-1 py-0.5">
            <GripVertical className="w-3.5 h-3.5 text-[#CBD5E1]/75 shrink-0" />
            <Pin className="w-3 h-3 text-[#E2E8F0] shrink-0" />
            <span className="text-[11px] font-black text-[#F1F5F9] truncate">
              {activeModule === 'bass'
                ? isAr
                  ? 'الباز'
                  : 'Bass'
                : isAr
                ? 'الكاريوكي'
                : 'Karaoke'}
            </span>
          </div>

          {/* Quick Zoom / Minimize / Close Controls */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleZoomOut}
              aria-label={isAr ? 'تصغير الحجم' : 'Zoom Out'}
              className="w-5 h-5 rounded bg-[#11151C] hover:bg-[#1E2430] border border-[#E2E8F0]/20 text-[#E2E8F0] flex items-center justify-center active-press pointer-events-auto"
            >
              <Minus className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={handleZoomIn}
              aria-label={isAr ? 'تكبير الحجم' : 'Zoom In'}
              className="w-5 h-5 rounded bg-[#11151C] hover:bg-[#1E2430] border border-[#E2E8F0]/20 text-[#E2E8F0] flex items-center justify-center active-press pointer-events-auto"
            >
              <Plus className="w-3 h-3" />
            </button>

            <button
              type="button"
              onClick={() => onToggleMinimize(true)}
              aria-label={isAr ? 'تصغير' : 'Minimize'}
              className="w-5 h-5 rounded bg-[#11151C] hover:bg-[#1E2430] border border-[#E2E8F0]/20 text-[#F8FAFC] flex items-center justify-center active-press pointer-events-auto"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={onClosePip}
              aria-label={isAr ? 'إغلاق' : 'Close'}
              className="w-5 h-5 rounded bg-[#1A0D10] hover:bg-rose-900/80 border border-rose-400/25 text-rose-200 flex items-center justify-center active-press pointer-events-auto"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Auto-Scaled Body Container (Never clips even at 150x110) */}
        <div className="flex-1 min-h-0 overflow-hidden relative">
          <div
            ref={bodyScaleRef}
            style={
              scaleFactor < 0.999
                ? {
                    transform: `scale(${scaleFactor})`,
                    transformOrigin: 'top left',
                    width: `${(100 / scaleFactor).toFixed(3)}%`,
                  }
                : { width: '100%' }
            }
          >
            {/* Dual Module Switcher */}
            {hasDualTabs && (
              <div className="px-2.5 pt-2 flex items-center gap-1.5 z-20 relative">
                <button
                  type="button"
                  onClick={() => setSelectedModule('bass')}
                  className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-black flex items-center justify-center gap-1.5 transition-colors pointer-events-auto ${
                    activeModule === 'bass'
                      ? 'bg-[#E2E8F0]/15 ring-1 ring-[#E2E8F0]/60 text-[#F8FAFC]'
                      : 'bg-[#050608] border border-white/5 text-neutral-400 hover:text-white'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      bassState.isRecording
                        ? 'bg-rose-500 animate-pulse'
                        : bassState.isPlaying
                        ? 'bg-emerald-400 animate-pulse'
                        : 'bg-[#CBD5E1]'
                    }`}
                  />
                  <span>{isAr ? 'الباز' : 'Bass'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedModule('karaoke')}
                  className={`flex-1 py-1 px-2 rounded-lg text-[10px] font-black flex items-center justify-center gap-1.5 transition-colors pointer-events-auto ${
                    activeModule === 'karaoke'
                      ? 'bg-[#E2E8F0]/15 ring-1 ring-[#E2E8F0]/60 text-[#F8FAFC]'
                      : 'bg-[#050608] border border-white/5 text-neutral-400 hover:text-white'
                  }`}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full ${
                      karaokeStatus.isRecordingMix
                        ? 'bg-rose-500 animate-pulse'
                        : karaokeStatus.isPlaying
                        ? 'bg-emerald-400 animate-pulse'
                        : 'bg-[#CBD5E1]'
                    }`}
                  />
                  <span>{isAr ? 'الكاريوكي' : 'Karaoke'}</span>
                </button>
              </div>
            )}

            {activeModule === 'bass' && showBass ? (
              <div className="p-2.5 space-y-2">
                <div className="flex items-center justify-between gap-2 bg-[#050608] border border-[#E2E8F0]/10 rounded-xl px-2.5 py-1.5">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono text-neutral-300">
                    <span className="font-black text-[#E2E8F0]">Ch {bassState.channel}</span>
                    <span className="text-neutral-600">·</span>
                    <span>{bassState.bpm}</span>
                    <span className="text-neutral-600">·</span>
                    <span className="text-emerald-400 font-bold">{bassState.activeRootName}</span>
                  </div>

                  <div dir="ltr" className="flex items-center gap-0.5">
                    {[1, 2, 3, 4].map((beat) => {
                      const lit = bassState.isPlaying && bassState.beatNumber === beat;
                      return (
                        <span
                          key={beat}
                          className={`w-4 h-4 rounded text-[9px] font-mono font-black flex items-center justify-center ${
                            lit
                              ? beat === 1
                                ? 'bg-[#E2E8F0] text-[#0A0C10] shadow-[0_0_8px_rgba(226,232,240,0.65)]'
                                : 'bg-emerald-400 text-[#0A0C10] shadow-[0_0_8px_rgba(52,211,153,0.55)]'
                              : 'bg-[#11151C] text-neutral-500'
                          }`}
                        >
                          {beat}
                        </span>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-1.5 z-20 relative">
                  <button
                    type="button"
                    onClick={() => void autoBassEngine.handleOneTapCycle()}
                    className={`py-2 px-2 rounded-xl font-black text-[11px] flex items-center justify-center gap-1 active-press pointer-events-auto ${
                      bassState.isRecording
                        ? 'crystal-ruby-jewel-active text-white animate-pulse'
                        : bassState.isPlaying
                        ? 'crystal-emerald-jewel-active text-[#0B0D12]'
                        : 'hardware-keycap-gold text-[#0B0D12]'
                    }`}
                  >
                    {bassState.isRecording ? (
                      <>
                        <Repeat className="w-3.5 h-3.5 animate-spin shrink-0" />
                        <span>{isAr ? 'لوب' : 'Loop'}</span>
                      </>
                    ) : (
                      <>
                        <Circle className="w-3 h-3 fill-rose-600 text-rose-600 shrink-0" />
                        <span>{bassState.isPlaying ? (isAr ? 'جديد' : 'New') : isAr ? 'تسجيل' : 'Rec'}</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    disabled={!bassState.hasLoop}
                    onClick={() => autoBassEngine.syncToBeatOne()}
                    className="py-2 px-2 rounded-xl crystal-sapphire-jewel text-white font-black text-[11px] flex items-center justify-center gap-1 active-press disabled:opacity-40 pointer-events-auto"
                  >
                    <Zap className="w-3.5 h-3.5 fill-current shrink-0" />
                    <span>SYNC</span>
                  </button>

                  {!bassState.isPlaying && !bassState.isRecording && bassState.hasLoop ? (
                    <button
                      type="button"
                      onClick={() => autoBassEngine.startLoopPlayback()}
                      className="py-2 px-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-[11px] flex items-center justify-center gap-1 active-press pointer-events-auto"
                    >
                      <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                      <span>{isAr ? 'تشغيل' : 'Play'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => autoBassEngine.stopBass(bassState.channel)}
                      className={`py-2 px-2 rounded-xl font-black text-[11px] flex items-center justify-center gap-1 active-press pointer-events-auto ${
                        bassState.isPlaying || bassState.isRecording
                          ? 'crystal-ruby-jewel text-white'
                          : 'bg-[#1A0D10] text-rose-300 border border-rose-500/20'
                      }`}
                    >
                      <Square className="w-3 h-3 fill-current shrink-0" />
                      <span>STOP</span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={onOpenBassPage}
                  className="w-full py-1 rounded-lg bg-[#050608] hover:bg-[#131720] border border-[#E2E8F0]/15 text-[10px] font-bold text-[#E2E8F0] flex items-center justify-center gap-1 z-20 relative pointer-events-auto"
                >
                  <ExternalLink className="w-3 h-3 text-[#CBD5E1]" />
                  <span>{isAr ? 'الباز' : 'Auto-Bass'}</span>
                </button>
              </div>
            ) : (
              <div className="p-2.5 space-y-2">
                {hasVideo && (
                  <div className="relative rounded-xl overflow-hidden bg-[#050608] shadow-[0_6px_16px_rgba(0,0,0,0.7)]">
                    <video
                      ref={videoRef}
                      src={karaokeStatus.videoUrl!}
                      muted
                      playsInline
                      preload="auto"
                      className="w-full h-24 object-cover pointer-events-none"
                    />
                    <div className="absolute inset-0 z-10" style={{ background: 'rgba(0,0,0,0.001)' }} />
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 bg-[#050608] border border-[#E2E8F0]/10 rounded-xl px-2.5 py-1.5">
                  <span className="text-[11px] font-black text-[#F8FAFC] truncate flex-1">
                    {karaokeStatus.trackName || (isAr ? 'الكاريوكي' : 'Karaoke')}
                  </span>
                  {karaokeStatus.isRecordingMix ? (
                    <span className="px-1.5 py-0.5 rounded bg-rose-950 text-rose-200 font-mono font-black text-[10px] shrink-0 flex items-center gap-1">
                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 animate-ping" />
                      {formatTime(karaokeStatus.recordingSeconds)}
                    </span>
                  ) : (
                    <span className="font-mono font-bold text-[10px] text-[#CBD5E1] shrink-0">
                      {formatTime(karaokeStatus.currentTime)} / {formatTime(karaokeStatus.duration)}
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-4 gap-1.5 z-20 relative">
                  <button
                    type="button"
                    disabled={!karaokeStatus.hasTrack}
                    onClick={() => karaokeActionsRef.current?.togglePlayPause()}
                    className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press disabled:opacity-40 pointer-events-auto ${
                      karaokeStatus.isPlaying
                        ? 'hardware-keycap-gold-active text-[#0B0D12]'
                        : 'hardware-keycap-gold text-[#0B0D12]'
                    }`}
                  >
                    {karaokeStatus.isPlaying ? (
                      <Pause className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Play className="w-3.5 h-3.5 fill-current" />
                    )}
                    <span>{karaokeStatus.isPlaying ? (isAr ? 'مؤقت' : 'Pause') : isAr ? 'تشغيل' : 'Play'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={!karaokeStatus.hasTrack}
                    onClick={() => karaokeActionsRef.current?.stop()}
                    className="py-2 rounded-xl crystal-ruby-jewel text-white font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press disabled:opacity-40 pointer-events-auto"
                  >
                    <Square className="w-3.5 h-3.5 fill-current" />
                    <span>{isAr ? 'إيقاف' : 'Stop'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => karaokeActionsRef.current?.toggleVocalRemover()}
                    className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press pointer-events-auto ${
                      karaokeStatus.vocalRemoverOn
                        ? 'crystal-emerald-jewel-active text-[#0B0D12]'
                        : 'bg-[#050608] border border-[#E2E8F0]/15 text-[#E2E8F0]'
                    }`}
                  >
                    <MicOff className="w-3.5 h-3.5" />
                    <span>{isAr ? 'عزل' : 'Vocal'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => karaokeActionsRef.current?.toggleRecordMix()}
                    className={`py-2 rounded-xl font-black text-[10px] flex flex-col items-center justify-center gap-0.5 active-press pointer-events-auto ${
                      karaokeStatus.isRecordingMix
                        ? 'crystal-ruby-jewel-active text-white animate-pulse'
                        : 'bg-[#1A0D10] border border-rose-500/20 text-rose-200'
                    }`}
                  >
                    {karaokeStatus.isRecordingMix ? (
                      <Square className="w-3.5 h-3.5 fill-current" />
                    ) : (
                      <Mic className="w-3.5 h-3.5 text-rose-400" />
                    )}
                    <span>{karaokeStatus.isRecordingMix ? (isAr ? 'حفظ' : 'Save') : isAr ? 'تسجيل' : 'Rec'}</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={onOpenKaraokePage}
                  className="w-full py-1 rounded-lg bg-[#050608] hover:bg-[#131720] border border-[#E2E8F0]/15 text-[10px] font-bold text-[#E2E8F0] flex items-center justify-center gap-1 z-20 relative pointer-events-auto"
                >
                  <ExternalLink className="w-3 h-3 text-[#CBD5E1]" />
                  <span>{isAr ? 'الكاريوكي' : 'Karaoke'}</span>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
