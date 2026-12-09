import React, { useState, useEffect, useRef } from 'react';
import { Check, Mic, MicOff, MessageSquare } from 'lucide-react';
import { NoteName } from '../types';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import {
  runBuiltInSmartCopilot,
  buildHybridAiContextPayload,
  executeUnifiedAppCommand,
  queryHybridGeminiBrain,
  matchOfflineEncyclopediaOnly,
  detectMessageLanguage,
} from '../services/localCopilotEngine';

const MIC_BTN_POS_KEY = 'korg_ai_mic_btn_pos';
const MIC_BTN_SIZE = 44;
const MIC_BTN_MARGIN = 8;

interface StageSpeechRecognition {
  lang: string;
  interimResults: boolean;
  continuous?: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getLiveViewportBounds(): { width: number; height: number } {
  if (typeof window === 'undefined') return { width: 360, height: 640 };
  const width = Math.max(240, window.innerWidth || document.documentElement?.clientWidth || 360);
  const height = Math.max(200, window.innerHeight || document.documentElement?.clientHeight || 640);
  return { width, height };
}

function clampMicBtnPos(x: number, y: number): { x: number; y: number } {
  if (typeof window === 'undefined') return { x, y };
  const { width, height } = getLiveViewportBounds();
  const maxX = Math.max(MIC_BTN_MARGIN, width - MIC_BTN_SIZE - MIC_BTN_MARGIN);
  const maxY = Math.max(MIC_BTN_MARGIN, height - MIC_BTN_SIZE - MIC_BTN_MARGIN);
  return {
    x: Math.min(maxX, Math.max(MIC_BTN_MARGIN, Math.round(x))),
    y: Math.min(maxY, Math.max(MIC_BTN_MARGIN, Math.round(y))),
  };
}

function loadInitialMicBtnPos(): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 14, y: 500 };
  const { height } = getLiveViewportBounds();
  try {
    const raw = localStorage.getItem(MIC_BTN_POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
      if (
        typeof parsed.x === 'number' &&
        Number.isFinite(parsed.x) &&
        typeof parsed.y === 'number' &&
        Number.isFinite(parsed.y)
      ) {
        return clampMicBtnPos(parsed.x, parsed.y);
      }
    }
  } catch {}
  return clampMicBtnPos(14, height - 62);
}

export interface DraggableFloatingAiMicButtonProps {
  isAr: boolean;
  activeBrand: 'korg' | 'yamaha';
  keyboardMode: KeyboardEngineMode;
  activeQuarterNotes: NoteName[];
  activeTab?: string;
  onApplyMaqam: (quarterNotes: NoteName[], maqamName: string) => void;
  onResetTashreeq: () => void;
  onPanic: () => void;
  onOpenVoiceCopilot: () => void;
}

export const DraggableFloatingAiMicButton: React.FC<DraggableFloatingAiMicButtonProps> = ({
  isAr,
  activeBrand,
  keyboardMode,
  activeQuarterNotes,
  activeTab = 'stage',
  onApplyMaqam,
  onResetTashreeq,
  onPanic,
  onOpenVoiceCopilot,
}) => {
  const [pos, setPos] = useState<{ x: number; y: number }>(() => loadInitialMicBtnPos());
  const [isDragging, setIsDragging] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [interimText, setInterimText] = useState<string>('');
  const [stageToast, setStageToast] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine
  );

  const posRef = useRef(pos);
  const dragRef = useRef<{
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
    moved: boolean;
  } | null>(null);
  const suppressClickRef = useRef(false);
  const recognitionRef = useRef<StageSpeechRecognition | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const lastTranscriptRef = useRef<string>('');
  const committedRef = useRef<boolean>(false);

  const actionsRef = useRef({
    activeBrand,
    keyboardMode,
    activeQuarterNotes,
    activeTab,
    onApplyMaqam,
    onResetTashreeq,
    onPanic,
    onOpenVoiceCopilot,
  });
  actionsRef.current = {
    activeBrand,
    keyboardMode,
    activeQuarterNotes,
    activeTab,
    onApplyMaqam,
    onResetTashreeq,
    onPanic,
    onOpenVoiceCopilot,
  };

  useEffect(() => {
    posRef.current = pos;
  }, [pos]);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const syncOnline = () => setIsOnline(navigator.onLine);
    let orientationTimer1: number | null = null;
    let orientationTimer2: number | null = null;

    const handleViewportUpdate = () => {
      setPos((prev) => {
        const clamped = clampMicBtnPos(prev.x, prev.y);
        posRef.current = clamped;
        return clamped;
      });
    };

    const handleOrientationChange = () => {
      handleViewportUpdate();
      if (orientationTimer1 !== null) window.clearTimeout(orientationTimer1);
      if (orientationTimer2 !== null) window.clearTimeout(orientationTimer2);
      orientationTimer1 = window.setTimeout(handleViewportUpdate, 80);
      orientationTimer2 = window.setTimeout(handleViewportUpdate, 260);
    };

    window.addEventListener('resize', handleViewportUpdate);
    window.addEventListener('orientationchange', handleOrientationChange);
    window.visualViewport?.addEventListener('resize', handleViewportUpdate);
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);

    return () => {
      window.removeEventListener('resize', handleViewportUpdate);
      window.removeEventListener('orientationchange', handleOrientationChange);
      window.visualViewport?.removeEventListener('resize', handleViewportUpdate);
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
      if (orientationTimer1 !== null) window.clearTimeout(orientationTimer1);
      if (orientationTimer2 !== null) window.clearTimeout(orientationTimer2);
      if (silenceTimerRef.current !== null) window.clearTimeout(silenceTimerRef.current);
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      try {
        recognitionRef.current?.stop();
      } catch {}
    };
  }, []);

  const showQuickToast = (msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setStageToast(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setStageToast(null);
    }, 2000);
  };

  const speakVoiceAnswer = (text: string, lang: 'ar' | 'en') => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const clean = text.replace(/[*#`_\[\]()]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!clean) return;
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = lang === 'ar' ? 'ar-SA' : 'en-US';
      utterance.rate = 1.02;
      utterance.pitch = 1.0;
      window.speechSynthesis.speak(utterance);
    } catch {}
  };

  const executeSpokenCommand = async (spoken: string) => {
    const trimmed = spoken.trim();
    if (!trimmed) return;
    const msgLang = detectMessageLanguage(trimmed);
    const currentlyOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const ctx = actionsRef.current;

    const actionsObj = {
      lang: msgLang,
      activeBrand: ctx.activeBrand,
      keyboardMode: ctx.keyboardMode,
      activeQuarterNotes: ctx.activeQuarterNotes,
      activeTab: ctx.activeTab,
      skipEncyclopediaWhenOnline: currentlyOnline,
      onApplyMaqam: ctx.onApplyMaqam,
      onResetTashreeq: ctx.onResetTashreeq,
      onPanic: ctx.onPanic,
    };

    if (!currentlyOnline) {
      const result = runBuiltInSmartCopilot(trimmed, actionsObj);

      if (result.handled) {
        const compact =
          result.shortStatusText ||
          (result.replyText
            ? result.replyText.split('\n')[0].slice(0, 95)
            : msgLang === 'ar'
            ? 'تم التنفيذ ✓'
            : 'Done ✓');
        showQuickToast(compact);
        speakVoiceAnswer(compact, msgLang);
        return;
      }

      const offlineNote = matchOfflineEncyclopediaOnly(trimmed, msgLang, ctx.activeTab, ctx.activeQuarterNotes);
      if (offlineNote) {
        const shortOffline = offlineNote.replace(/\s+/g, ' ').trim();
        showQuickToast(shortOffline.length > 105 ? `${shortOffline.slice(0, 102)}...` : shortOffline);
        speakVoiceAnswer(shortOffline, msgLang);
        return;
      }

      const fallbackOffline =
        msgLang === 'ar'
          ? `أنت في وضع الأوفلاين: ${trimmed} تنفذ محلياً.`
          : `Offline mode: ${trimmed}`;
      showQuickToast(fallbackOffline);
      speakVoiceAnswer(fallbackOffline, msgLang);
      return;
    }

    showQuickToast(msgLang === 'ar' ? `جاري التوضيح: "${trimmed}"...` : `Explaining "${trimmed}"...`);
    const contextPayload = buildHybridAiContextPayload(
      msgLang,
      ctx.activeBrand,
      ctx.activeQuarterNotes,
      ctx.activeTab
    );
    const enhancedPrompt = `User is asking about feature/button or tab "${ctx.activeTab || 'stage'}": ${trimmed}. Explain clearly and concisely in 1-2 short sentences so the musician hears the spoken answer immediately.`;

    const hybridReply = await queryHybridGeminiBrain(enhancedPrompt, msgLang, [], contextPayload);
    if (hybridReply) {
      if (hybridReply.source === 'gemini' && hybridReply.functionCalls.length > 0) {
        const executedStatuses: string[] = [];
        for (const fc of hybridReply.functionCalls) {
          const execRes = executeUnifiedAppCommand(fc, actionsObj, trimmed);
          if (execRes.handled && (execRes.shortStatusText || execRes.summaryText)) {
            executedStatuses.push(execRes.shortStatusText || execRes.summaryText);
          }
        }
        if (executedStatuses.length > 0) {
          const joined = executedStatuses.join(' · ').slice(0, 105);
          showQuickToast(joined);
          speakVoiceAnswer(joined, msgLang);
          return;
        }
      }
      if (hybridReply.text) {
        const shortReply = hybridReply.text.replace(/\s+/g, ' ').trim();
        const displayPill = shortReply.length > 115 ? `${shortReply.slice(0, 112)}...` : shortReply;
        showQuickToast(displayPill);
        speakVoiceAnswer(shortReply, msgLang);
        return;
      }
    }

    const fallbackAns =
      msgLang === 'ar'
        ? `زر ${ctx.activeTab || 'الصفحة'} أو الميزة المطلوبة تدعم التحكم الحي والتشريق.`
        : `Feature on ${ctx.activeTab || 'page'} supports live control.`;
    showQuickToast(fallbackAns);
    speakVoiceAnswer(fallbackAns, msgLang);
  };

  const commitVoiceCapture = () => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (committedRef.current) return;
    const captured = lastTranscriptRef.current.trim();
    committedRef.current = true;
    try {
      recognitionRef.current?.stop();
    } catch {}
    recognitionRef.current = null;
    setIsListening(false);
    setInterimText('');
    if (captured) {
      void executeSpokenCommand(captured);
    }
  };

  const startDirectStageVoice = () => {
    if (typeof window === 'undefined') return;

    // Immediately mute any active speechSynthesis playback
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}

    // If already listening, stop and immediately execute what was captured
    if (isListening && recognitionRef.current) {
      commitVoiceCapture();
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => StageSpeechRecognition;
      webkitSpeechRecognition?: new () => StageSpeechRecognition;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      showQuickToast(isAr ? 'الاستماع الفوري غير مدعوم — فتح المحادثة' : 'Voice unsupported — opening chat');
      actionsRef.current.onOpenVoiceCopilot();
      return;
    }

    try {
      lastTranscriptRef.current = '';
      committedRef.current = false;
      setInterimText('');

      const recognition = new SpeechRec();
      recognition.lang = isAr ? 'ar-SA' : 'en-US';
      recognition.interimResults = true;
      recognition.continuous = true;
      recognition.maxAlternatives = 1;
      recognitionRef.current = recognition;

      recognition.onstart = () => {
        setIsListening(true);
      };

      recognition.onresult = (event) => {
        const parts: string[] = [];
        for (let i = 0; i < event.results.length; i++) {
          const t = event.results[i]?.[0]?.transcript;
          if (t) parts.push(t);
        }
        const combined = parts.join(' ').trim();
        if (combined) {
          lastTranscriptRef.current = combined;
          setInterimText(combined);
          if (silenceTimerRef.current !== null) {
            window.clearTimeout(silenceTimerRef.current);
          }
          silenceTimerRef.current = window.setTimeout(() => {
            commitVoiceCapture();
          }, 700);
        }
      };

      recognition.onerror = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        setIsListening(false);
        setInterimText('');
        recognitionRef.current = null;
        if (!committedRef.current) {
          showQuickToast(isAr ? 'تعذر التقاط الصوت — تأكد من إذن الميكروفون' : 'Mic capture failed — check permission');
        }
      };

      recognition.onend = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        if (!committedRef.current && lastTranscriptRef.current.trim()) {
          commitVoiceCapture();
          return;
        }
        setIsListening(false);
        setInterimText('');
        recognitionRef.current = null;
      };

      recognition.start();
    } catch {
      setIsListening(false);
      recognitionRef.current = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    suppressClickRef.current = false;
    const clampedStart = clampMicBtnPos(posRef.current.x, posRef.current.y);
    dragRef.current = {
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: clampedStart.x,
      startY: clampedStart.y,
      moved: false,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;

    const dx = e.clientX - active.startClientX;
    const dy = e.clientY - active.startClientY;

    if (!active.moved && Math.hypot(dx, dy) > 5) {
      active.moved = true;
      setIsDragging(true);
    }

    if (active.moved) {
      const next = clampMicBtnPos(active.startX + dx, active.startY + dy);
      posRef.current = next;
      setPos(next);
    }
  };

  const finishPointer = (e: React.PointerEvent<HTMLButtonElement>) => {
    const active = dragRef.current;
    if (!active || active.pointerId !== e.pointerId) return;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}

    const wasMoved = active.moved;
    dragRef.current = null;
    setIsDragging(false);

    if (wasMoved) {
      suppressClickRef.current = true;
      try {
        localStorage.setItem(MIC_BTN_POS_KEY, JSON.stringify(posRef.current));
      } catch {}
    }
  };

  const handleClick = () => {
    if (suppressClickRef.current) {
      suppressClickRef.current = false;
      return;
    }
    startDirectStageVoice();
  };

  return (
    <>
      {/* Compact 2-Second Global Feedback Toast & Live Interim Indicator */}
      {(stageToast || isListening) && (
        <div
          dir="auto"
          style={{ unicodeBidi: 'plaintext' }}
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-[10040] px-3.5 py-2 rounded-full bg-[#090A0F]/95 border border-[#F5D061]/75 text-[#F5D061] text-xs font-bold shadow-[0_8px_28px_rgba(0,0,0,0.92),0_0_16px_rgba(245,208,97,0.32)] backdrop-blur-md flex items-center gap-2 max-w-[90vw] pointer-events-none"
        >
          {isListening ? (
            <>
              <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping shrink-0" />
              <span className="truncate text-white">
                {interimText || (isAr ? 'تكلّم الآن... (تنفيذ فوري)' : 'Speak command now...')}
              </span>
            </>
          ) : (
            <>
              <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span className="truncate">{stageToast}</span>
            </>
          )}
        </div>
      )}

      <div
        dir="ltr"
        style={{
          position: 'fixed',
          left: `${pos.x}px`,
          top: `${pos.y}px`,
          right: 'auto',
          bottom: 'auto',
          touchAction: 'none',
        }}
        className="fixed z-[9995]"
      >
        <button
          type="button"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={finishPointer}
          onPointerCancel={finishPointer}
          onClick={handleClick}
          style={{ touchAction: 'none' }}
          aria-label={isAr ? 'التحكم الصوتي السريع (أو اسحب للتحريك)' : 'Instant Voice MIDI Control (Tap or Drag)'}
          title={
            isAr
              ? 'اضغط للتنفيذ الصوتي الفوري · اسحب لتحريك الزر'
              : 'Tap for instant voice MIDI command · Drag to move'
          }
          className={`relative w-11 h-11 rounded-full flex items-center justify-center backdrop-blur-md select-none ${
            isListening
              ? 'bg-rose-600/95 border-2 border-rose-300 text-white animate-pulse shadow-[0_0_22px_rgba(244,63,94,0.85)]'
              : 'bg-[#090A0F]/95 hover:bg-[#14120A] border border-[#F5D061]/75 text-[#F5D061] shadow-[0_6px_22px_rgba(0,0,0,0.92),0_0_14px_rgba(245,208,97,0.3)]'
          } ${
            isDragging
              ? 'scale-110 ring-2 ring-[#F5D061] cursor-grabbing'
              : 'transition-transform active:scale-95 cursor-grab'
          }`}
        >
          {isListening ? (
            <MicOff className="w-5 h-5 text-white pointer-events-none" />
          ) : (
            <Mic className="w-5 h-5 text-[#F5D061] pointer-events-none" />
          )}
          {isOnline && !isListening && (
            <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-400 border border-[#090A0F] shadow-[0_0_6px_#34D399] pointer-events-none" />
          )}
        </button>

        {/* Subtle corner mini-badge to open full chat/text AI Copilot modal on demand */}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            onOpenVoiceCopilot();
          }}
          aria-label={isAr ? 'فتح نافذة المحادثة والكتابة' : 'Open AI Chat & Text Input'}
          title={isAr ? 'فتح نافذة الكتابة والموسوعة' : 'Open Chat & Text Input'}
          className="absolute -bottom-1 -right-1 w-5 h-5 rounded-full bg-[#0B0D14] hover:bg-[#1A1608] border border-[#F5D061]/70 text-[#F5D061] flex items-center justify-center shadow-md active:scale-90 transition-transform"
        >
          <MessageSquare className="w-2.5 h-2.5" />
        </button>
      </div>
    </>
  );
};
