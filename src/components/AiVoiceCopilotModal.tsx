import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Send,
  Bot,
  User,
  X,
  Loader2,
  Wifi,
  GripHorizontal,
  Film,
  FileAudio,
  FileCode2,
  KeyRound,
  Eye,
  EyeOff,
  Check,
} from 'lucide-react';
import { NoteName } from '../types';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import {
  runBuiltInSmartCopilot,
  buildLocalFallbackHelpReply,
  buildHybridAiContextPayload,
  executeUnifiedAppCommand,
  queryHybridGeminiBrain,
  matchOfflineEncyclopediaOnly,
  detectMessageLanguage,
  hasExplicitExecutionCommand,
  HybridFunctionCall,
  HybridAttachmentPayload,
} from '../services/localCopilotEngine';
import {
  analyzeSelectedFileForCopilot,
  AnalyzedAttachment,
} from '../services/synthMediaAnalyzer';
import {
  getResolvedGeminiApiKey,
  saveResolvedGeminiApiKey,
  hasValidGeminiApiKey,
} from '../services/geminiKeyResolver';

export interface ProactiveGuideSeed {
  id: string;
  assistantText: string;
  autoListen?: boolean;
}

interface AiVoiceCopilotModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: 'ar' | 'en';
  activeBrand: 'korg' | 'yamaha';
  keyboardMode: KeyboardEngineMode;
  activeQuarterNotes: NoteName[];
  activeTab?: string;
  autoStartVoice?: boolean;
  proactiveGuideSeed?: ProactiveGuideSeed | null;
  onApplyMaqam: (quarterNotes: NoteName[], maqamName: string) => void;
  onResetTashreeq: () => void;
  onPanic: () => void;
}

interface ChatMessageAttachment {
  kind: AnalyzedAttachment['kind'];
  fileName: string;
  badgeText: string;
  previewUrl?: string;
}

interface ChatMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  timestamp: string;
  attachment?: ChatMessageAttachment;
}

interface SpeechRecognitionInstance {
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

export const AiVoiceCopilotModal: React.FC<AiVoiceCopilotModalProps> = ({
  isOpen,
  onClose,
  lang,
  activeBrand,
  keyboardMode,
  activeQuarterNotes,
  activeTab = 'stage',
  autoStartVoice = false,
  proactiveGuideSeed = null,
  onApplyMaqam,
  onResetTashreeq,
  onPanic,
}) => {
  const isAr = lang === 'ar';
  const [voiceLang, setVoiceLang] = useState<'ar' | 'en'>('ar');
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      sender: 'assistant',
      text: 'أهلاً بك في Maqam Stage Pro — المساعد الموسيقي الذكي للعازفين حول العالم. اسأل عن أي ميزة في التطبيق أو مقام موسيقي، أو اطلب تنفيذ أي أمر على الأورج وسأكون معك في كل خطوة.',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [inputText, setInputText] = useState<string>('');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [voiceStatusNote, setVoiceStatusNote] = useState<string | null>(null);
  const [isSpeakingEnabled, setIsSpeakingEnabled] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [viewportMetrics, setViewportMetrics] = useState<{ width: number; height: number; offsetTop: number } | null>(null);
  const [panelPos, setPanelPos] = useState<{ x: number; y: number } | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [pendingAttachment, setPendingAttachment] = useState<AnalyzedAttachment | null>(null);
  const [isPreparingAttachment, setIsPreparingAttachment] = useState<boolean>(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const panelRef = useRef<HTMLDivElement | null>(null);
  const dragStartRef = useRef<{ pointerX: number; pointerY: number; startX: number; startY: number } | null>(null);
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const autoListenTriggeredRef = useRef<boolean>(false);
  const lastSeedIdRef = useRef<string | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const lastTranscriptRef = useRef<string>('');
  const committedVoiceRef = useRef<boolean>(false);

  useEffect(() => {
    return () => {
      for (const url of objectUrlsRef.current) {
        try {
          URL.revokeObjectURL(url);
        } catch {}
      }
      objectUrlsRef.current = [];
    };
  }, []);

  const clampPanelPosition = (
    rawX: number,
    rawY: number,
    metrics?: { width: number; height: number; offsetTop: number } | null
  ): { x: number; y: number } => {
    if (typeof window === 'undefined') return { x: rawX, y: rawY };
    const vw = metrics?.width ?? window.visualViewport?.width ?? window.innerWidth;
    const vh = metrics?.height ?? window.visualViewport?.height ?? window.innerHeight;
    const offsetTop = metrics?.offsetTop ?? window.visualViewport?.offsetTop ?? 0;

    const rect = panelRef.current?.getBoundingClientRect();
    const panelW = rect?.width && rect.width > 0 ? rect.width : Math.min(Math.round(vw * 0.92), 430);
    const panelH = rect?.height && rect.height > 0 ? rect.height : Math.max(250, Math.min(Math.round(vh * 0.68), 520));

    const minX = 8;
    const maxX = Math.max(minX, Math.round(vw - panelW - 8));
    const minY = Math.round(offsetTop + 8);
    const maxY = Math.max(minY, Math.round(offsetTop + vh - panelH - 8));

    return {
      x: Math.min(maxX, Math.max(minX, Math.round(rawX))),
      y: Math.min(maxY, Math.max(minY, Math.round(rawY))),
    };
  };

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [messages, isLoading]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const syncOnline = () => setIsOnline(navigator.onLine);
    window.addEventListener('online', syncOnline);
    window.addEventListener('offline', syncOnline);
    return () => {
      window.removeEventListener('online', syncOnline);
      window.removeEventListener('offline', syncOnline);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const syncViewport = () => {
      const vv = window.visualViewport;
      const nextMetrics = vv
        ? {
            width: Math.round(vv.width),
            height: Math.round(vv.height),
            offsetTop: Math.round(vv.offsetTop),
          }
        : {
            width: window.innerWidth,
            height: window.innerHeight,
            offsetTop: 0,
          };
      setViewportMetrics(nextMetrics);
      setPanelPos((prev) => {
        if (!prev) {
          const initW = Math.min(Math.round(nextMetrics.width * 0.92), 430);
          const initH = Math.max(250, Math.min(Math.round(nextMetrics.height * 0.68), 520));
          return clampPanelPosition(
            Math.round((nextMetrics.width - initW) / 2),
            Math.round(nextMetrics.offsetTop + Math.max(12, (nextMetrics.height - initH) / 2)),
            nextMetrics
          );
        }
        return clampPanelPosition(prev.x, prev.y, nextMetrics);
      });
    };
    syncViewport();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewport);
    vv?.addEventListener('scroll', syncViewport);
    window.addEventListener('resize', syncViewport);
    return () => {
      vv?.removeEventListener('resize', syncViewport);
      vv?.removeEventListener('scroll', syncViewport);
      window.removeEventListener('resize', syncViewport);
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isDragging || typeof window === 'undefined') return;

    const handleMouseMove = (e: MouseEvent) => {
      if (!dragStartRef.current) return;
      const dx = e.clientX - dragStartRef.current.pointerX;
      const dy = e.clientY - dragStartRef.current.pointerY;
      setPanelPos(clampPanelPosition(dragStartRef.current.startX + dx, dragStartRef.current.startY + dy));
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!dragStartRef.current || e.touches.length === 0) return;
      e.preventDefault();
      const touch = e.touches[0];
      const dx = touch.clientX - dragStartRef.current.pointerX;
      const dy = touch.clientY - dragStartRef.current.pointerY;
      setPanelPos(clampPanelPosition(dragStartRef.current.startX + dx, dragStartRef.current.startY + dy));
    };

    const stopDrag = () => {
      setIsDragging(false);
      dragStartRef.current = null;
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', stopDrag);
    window.addEventListener('touchmove', handleTouchMove, { passive: false });
    window.addEventListener('touchend', stopDrag);
    window.addEventListener('touchcancel', stopDrag);

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', stopDrag);
      window.removeEventListener('touchmove', handleTouchMove);
      window.removeEventListener('touchend', stopDrag);
      window.removeEventListener('touchcancel', stopDrag);
    };
  }, [isDragging]);

  const stopSpeechAndListening = () => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    try {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}
    try {
      if (recognitionRef.current) {
        recognitionRef.current.stop();
        recognitionRef.current = null;
      }
    } catch {}
    setIsListening(false);
  };

  useEffect(() => {
    if (!isOpen) {
      autoListenTriggeredRef.current = false;
      stopSpeechAndListening();
      return;
    }

    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 60);

    if (proactiveGuideSeed && proactiveGuideSeed.id !== lastSeedIdRef.current) {
      lastSeedIdRef.current = proactiveGuideSeed.id;
      setMessages((prev) => [
        ...prev,
        {
          id: proactiveGuideSeed.id,
          sender: 'assistant',
          text: proactiveGuideSeed.assistantText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      if (proactiveGuideSeed.autoListen && !autoListenTriggeredRef.current) {
        autoListenTriggeredRef.current = true;
        handleStartListening(true);
      }
    } else if (autoStartVoice && !autoListenTriggeredRef.current) {
      autoListenTriggeredRef.current = true;
      handleStartListening(true);
    }

    return () => {
      stopSpeechAndListening();
    };
  }, [isOpen, autoStartVoice, proactiveGuideSeed]);

  if (!isOpen) return null;

  const speakText = (text: string) => {
    if (!isSpeakingEnabled || typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    try {
      window.speechSynthesis.cancel();
      const clean = text.replace(/[*_#`]/g, '').trim();
      if (!clean) return;
      const utterance = new SpeechSynthesisUtterance(clean);
      utterance.lang = detectMessageLanguage(clean) === 'ar' ? 'ar-SA' : 'en-US';
      utterance.rate = 1.05;
      window.speechSynthesis.speak(utterance);
    } catch {}
  };

  const handleStartListening = (silentUnsupported = false) => {
    if (typeof window === 'undefined') return;
    // Immediately silence any active TTS playback on mic press
    try {
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    } catch {}

    if (isListening && recognitionRef.current) {
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      const pending = lastTranscriptRef.current.trim();
      committedVoiceRef.current = true;
      try {
        recognitionRef.current.stop();
      } catch {}
      recognitionRef.current = null;
      setIsListening(false);
      if (pending) {
        void handleSendMessage(pending);
      }
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionInstance;
      webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (!silentUnsupported) {
        setVoiceStatusNote(
          voiceLang === 'ar' || isAr
            ? 'الإملاء الصوتي غير مدعوم في هذا المتصفح — يمكنك الكتابة مباشرة بالأسفل.'
            : 'Voice dictation is not supported in this browser — type your command below.'
        );
      }
      return;
    }

    const commitVoiceTranscript = () => {
      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
        silenceTimerRef.current = null;
      }
      if (committedVoiceRef.current) return;
      const finalTxt = lastTranscriptRef.current.trim();
      committedVoiceRef.current = true;
      try {
        recognitionRef.current?.stop();
      } catch {}
      recognitionRef.current = null;
      setIsListening(false);
      if (finalTxt) {
        void handleSendMessage(finalTxt);
      }
    };

    try {
      setVoiceStatusNote(null);
      lastTranscriptRef.current = '';
      committedVoiceRef.current = false;
      const recognition = new SpeechRec();
      recognition.lang = voiceLang === 'en' ? 'en-US' : 'ar-SA';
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
          setInputText(combined);
          if (silenceTimerRef.current !== null) {
            window.clearTimeout(silenceTimerRef.current);
          }
          silenceTimerRef.current = window.setTimeout(() => {
            commitVoiceTranscript();
          }, 700);
        }
      };

      recognition.onerror = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        setIsListening(false);
        recognitionRef.current = null;
        if (!silentUnsupported && !committedVoiceRef.current) {
          setVoiceStatusNote(
            isAr
              ? 'تعذر التقاط الصوت — تأكد من إذن الميكروفون أو اكتب الطلب مباشرة.'
              : 'Could not capture audio — check mic permission or type below.'
          );
        }
      };

      recognition.onend = () => {
        if (silenceTimerRef.current !== null) {
          window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = null;
        }
        if (!committedVoiceRef.current && lastTranscriptRef.current.trim()) {
          commitVoiceTranscript();
          return;
        }
        setIsListening(false);
        recognitionRef.current = null;
      };

      recognition.start();
    } catch {
      setIsListening(false);
      recognitionRef.current = null;
    }
  };

  const executeToolCalls = (
    toolCalls: HybridFunctionCall[],
    replyLang: 'ar' | 'en' = 'ar',
    sourceUserMessage: string = ''
  ): string[] => {
    // Strict Command Filter: never modify Mixer, Upper 1, Sounds, or Maqam on questions/inquiries
    if (!hasExplicitExecutionCommand(sourceUserMessage)) {
      return [];
    }
    const executedSummaries: string[] = [];
    for (const tc of toolCalls) {
      const res = executeUnifiedAppCommand(
        tc,
        {
          lang: replyLang,
          activeBrand,
          keyboardMode,
          activeQuarterNotes,
          onApplyMaqam,
          onResetTashreeq,
          onPanic,
        },
        sourceUserMessage
      );
      if (res.handled && res.summaryText) {
        executedSummaries.push(res.summaryText);
      }
    }
    return executedSummaries;
  };

  const clearPendingAttachment = (revokeIfUnused = true) => {
    if (revokeIfUnused && pendingAttachment?.previewUrl) {
      try {
        URL.revokeObjectURL(pendingAttachment.previewUrl);
      } catch {}
    }
    setPendingAttachment(null);
    setAttachmentError(null);
  };

  const handleFilePicked = async (
    event: React.ChangeEvent<HTMLInputElement>,
    forcedKind?: 'image' | 'video' | 'auto'
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setAttachmentError(null);
    setIsPreparingAttachment(true);
    try {
      const analyzed = await analyzeSelectedFileForCopilot(file, forcedKind);
      if (pendingAttachment?.previewUrl) {
        try {
          URL.revokeObjectURL(pendingAttachment.previewUrl);
        } catch {}
      }
      if (analyzed.previewUrl) {
        objectUrlsRef.current.push(analyzed.previewUrl);
      }
      setPendingAttachment(analyzed);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر قراءة الملف المختار.';
      setAttachmentError(msg);
    } finally {
      setIsPreparingAttachment(false);
    }
  };

  const buildDefaultPromptForAttachment = (att: AnalyzedAttachment): string => {
    if (att.kind === 'image') {
      return 'افحص هذه الصورة بدقة (شاشة الأورج، الكابلات، أو واجهة التطبيق) وأخبرني بما تراه والتوصيات المناسبة.';
    }
    if (att.kind === 'video') {
      return 'افحص هذا الفيديو بدقة (العزف، الصوت، المقام، أو التوصيل) وأعطني تقييماً عملياً واقتراحات.';
    }
    if (att.kind === 'audio') {
      return `استمع إلى هذا المقطع الصوتي (${att.fileName}) وحلّل المقام، التشريق (-50 سنت)، نقاوة الصوت، واقتراحات MAXX EQ المناسبة.`;
    }
    return `افحص هذا الملف الموسيقي (${att.fileName}) وقيّم توافقه وجودته وكيفية تشغيله أو تحميله على الأورج والتطبيق.`;
  };

  const handleSendMessage = async (overrideText?: string) => {
    const rawTypedText = (overrideText !== undefined ? overrideText : inputText).trim();
    const attached = overrideText === undefined ? pendingAttachment : null;
    if ((!rawTypedText && !attached) || isLoading || isPreparingAttachment) return;

    if (overrideText === undefined) {
      setInputText('');
      if (attached) {
        // Keep previewUrl alive for the chat bubble, just clear pending slot
        setPendingAttachment(null);
        setAttachmentError(null);
      }
    }
    setVoiceStatusNote(null);

    const displayUserText =
      rawTypedText ||
      (attached?.kind === 'image'
        ? `📷 فحص صورة: ${attached.fileName}`
        : attached?.kind === 'video'
          ? `🎬 فحص فيديو: ${attached.fileName}`
          : attached?.kind === 'audio'
            ? `🎵 فحص صوت: ${attached.fileName}`
            : `📂 فحص ملف: ${attached?.fileName || 'ملف موسيقي'}`);

    const promptForModel = rawTypedText || (attached ? buildDefaultPromptForAttachment(attached) : '');

    const userMessage: ChatMessage = {
      id: Date.now().toString(),
      sender: 'user',
      text: displayUserText,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      attachment: attached
        ? {
            kind: attached.kind,
            fileName: attached.fileName,
            badgeText: attached.badgeText,
            previewUrl: attached.previewUrl,
          }
        : undefined,
    };

    const recentHistory = messages
      .filter((m) => m.id !== 'welcome')
      .slice(-8)
      .map((m) => ({ sender: m.sender, text: m.text }));

    setMessages((prev) => [...prev, userMessage]);

    const currentlyOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const msgLang = detectMessageLanguage(promptForModel);
    const hasAttachment = Boolean(attached);

    // 1. Offline Stage Backup ONLY when internet is completely unavailable AND no media/file needs Gemini
    if (!currentlyOnline) {
      if (attached?.fileAnalysisReport) {
        const offlineLines =
          msgLang === 'ar'
            ? attached.fileAnalysisReport.summaryLinesAr
            : attached.fileAnalysisReport.summaryLinesEn;
        const offlineReportText = [
          msgLang === 'ar'
            ? `تم فحص الملف محلياً (وضع الأوفلاين): ${attached.fileName}`
            : `Local Binary Inspection (Offline Mode): ${attached.fileName}`,
          ...offlineLines,
        ].join('\n• ');
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_offline_file`,
            sender: 'assistant',
            text: offlineReportText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        speakText(offlineReportText);
        return;
      }

      if (hasAttachment) {
        const mediaOfflineMsg =
          msgLang === 'ar'
            ? 'تحليل الصور والفيديو والملفات عبر Google Gemini يتطلب توفر اتصال بالإنترنت. يرجى تفعيل الإنترنت وإعادة الإرسال.'
            : 'Analyzing photos, video, or files with Google Gemini requires an active internet connection.';
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_offline_media`,
            sender: 'assistant',
            text: mediaOfflineMsg,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        return;
      }

      const localResult = runBuiltInSmartCopilot(promptForModel, {
        lang: msgLang,
        activeBrand,
        keyboardMode,
        activeQuarterNotes,
        activeTab,
        skipEncyclopediaWhenOnline: false,
        onApplyMaqam,
        onResetTashreeq,
        onPanic,
      });

      const offlineMsg =
        (localResult.handled && localResult.replyText) ||
        matchOfflineEncyclopediaOnly(promptForModel, msgLang, activeTab, activeQuarterNotes) ||
        buildLocalFallbackHelpReply(msgLang);

      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_offline`,
          sender: 'assistant',
          text: offlineMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
      speakText(offlineMsg);
      return;
    }

    setIsLoading(true);

    try {
      const attachmentPayload: HybridAttachmentPayload | undefined = attached
        ? {
            mediaAttachments: attached.inlineData
              ? [
                  {
                    mimeType: attached.inlineData.mimeType,
                    data: attached.inlineData.data,
                    fileName: attached.fileName,
                    kind: attached.kind,
                  },
                ]
              : undefined,
            fileAnalysisReport: attached.fileAnalysisReport
              ? (attached.fileAnalysisReport as unknown as Record<string, unknown>)
              : undefined,
            technicalSummaryText: attached.technicalSummaryText,
          }
        : undefined;

      // 2. Online Pure Unrestricted Gemini Engine (Offline Regex strictly disabled here & whenever attached)
      const contextPayload = buildHybridAiContextPayload(msgLang, activeBrand, activeQuarterNotes, activeTab);
      const hybridReply = await queryHybridGeminiBrain(
        promptForModel,
        msgLang,
        recentHistory,
        contextPayload,
        attachmentPayload
      );

      if (hybridReply) {
        let toolSummaries: string[] = [];
        if (
          !hasAttachment &&
          hybridReply.source === 'gemini' &&
          hybridReply.functionCalls.length > 0 &&
          hasExplicitExecutionCommand(promptForModel)
        ) {
          toolSummaries = executeToolCalls(hybridReply.functionCalls, msgLang, promptForModel);
        }

        const replyParts = [...toolSummaries];
        if (hybridReply.text && hybridReply.text.trim()) {
          if (toolSummaries.length === 0 || !toolSummaries.some((s) => hybridReply.text.includes(s))) {
            replyParts.push(hybridReply.text.trim());
          }
        }

        const onlineEmptyFallback =
          msgLang === 'ar'
            ? 'تعذر الحصول على رد من Google Gemini الآن — يرجى المحاولة مرة أخرى.'
            : 'No response returned from Google Gemini right now — please try again.';

        const assistantReplyText = replyParts.join('\n') || onlineEmptyFallback;

        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_ai`,
            sender: 'assistant',
            text: assistantReplyText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        speakText(assistantReplyText);
        return;
      }

      // 3. When online (or when attachment exists), NEVER fall back to Offline Regex stage commands
      if (attached?.fileAnalysisReport) {
        const lines =
          msgLang === 'ar'
            ? attached.fileAnalysisReport.summaryLinesAr
            : attached.fileAnalysisReport.summaryLinesEn;
        const localInspectionText = [
          msgLang === 'ar'
            ? `تقرير الفحص الثنائي للملف (${attached.fileName}):`
            : `Local Binary Inspection Report (${attached.fileName}):`,
          ...lines,
        ].join('\n• ');
        setMessages((prev) => [
          ...prev,
          {
            id: `${Date.now()}_file_fallback`,
            sender: 'assistant',
            text: localInspectionText,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
          },
        ]);
        speakText(localInspectionText);
        return;
      }

      const onlineUnavailableMsg =
        msgLang === 'ar'
          ? 'تعذر الاتصال بمحرك Google Gemini حالياً. تحقق من اتصال الإنترنت أو إعدادات GEMINI_API_KEY على السيرفر ثم أعد المحاولة.'
          : 'Unable to reach Google Gemini right now. Please check your internet connection or server GEMINI_API_KEY and try again.';

      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_online_err`,
          sender: 'assistant',
          text: onlineUnavailableMsg,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } catch {
      const errorText =
        msgLang === 'ar'
          ? 'حدث خطأ أثناء الاتصال بمحرك Google Gemini — يرجى المحاولة مرة أخرى.'
          : 'An error occurred while contacting Google Gemini — please try again.';
      setMessages((prev) => [
        ...prev,
        {
          id: `${Date.now()}_err`,
          sender: 'assistant',
          text: errorText,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setIsLoading(false);
    }
  };

  const handleClose = () => {
    stopSpeechAndListening();
    onClose();
  };

  const startDragAt = (clientX: number, clientY: number, target: EventTarget | null) => {
    if (target instanceof HTMLElement && target.closest('button, a, input, select, textarea')) {
      return;
    }
    const rect = panelRef.current?.getBoundingClientRect();
    const currentX = panelPos?.x ?? (rect ? Math.round(rect.left) : 16);
    const currentY = panelPos?.y ?? (rect ? Math.round(rect.top) : 48);
    dragStartRef.current = {
      pointerX: clientX,
      pointerY: clientY,
      startX: currentX,
      startY: currentY,
    };
    setIsDragging(true);
  };

  const modalMaxHeightPx = viewportMetrics
    ? Math.max(250, Math.min(Math.round(viewportMetrics.height * 0.68), viewportMetrics.height - 16, 540))
    : undefined;

  return (
    <div
      style={{ pointerEvents: 'none' }}
      className="fixed inset-0 z-[10050] pointer-events-none"
    >
      <div
        ref={panelRef}
        dir="rtl"
        style={{
          unicodeBidi: 'plaintext',
          pointerEvents: 'auto',
          position: 'fixed',
          left: panelPos ? `${panelPos.x}px` : '50%',
          top: panelPos ? `${panelPos.y}px` : '50%',
          ...(panelPos ? {} : { transform: 'translate(-50%, -50%)' }),
          ...(modalMaxHeightPx ? { height: `${modalMaxHeightPx}px`, maxHeight: `${modalMaxHeightPx}px` } : {}),
        }}
        className={`bg-gradient-to-b from-[#0B0D14] to-[#050608] border border-[#F5D061]/55 rounded-2xl w-[min(92vw,430px)] h-[68dvh] max-h-[calc(100dvh-16px)] flex flex-col shadow-[0_24px_64px_rgba(0,0,0,0.92)] overflow-hidden ${
          isDragging ? 'ring-2 ring-[#F5D061]/60' : ''
        }`}
      >
        {/* Draggable Header */}
        <div
          onMouseDown={(e) => startDragAt(e.clientX, e.clientY, e.target)}
          onTouchStart={(e) => {
            if (e.touches.length > 0) {
              startDragAt(e.touches[0].clientX, e.touches[0].clientY, e.target);
            }
          }}
          style={{ touchAction: 'none' }}
          title="اسحب لتحريك النافذة في أي مكان"
          className="px-3.5 py-2.5 bg-gradient-to-r from-[#1A1608] via-[#241D0B] to-[#0E0D08] border-b border-[#F5D061]/25 flex items-center justify-between shrink-0 cursor-grab active:cursor-grabbing select-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-[#F5D061]/15 border border-[#F5D061]/45 flex items-center justify-center text-[#F5D061] shadow-[0_0_12px_rgba(245,208,97,0.28)] shrink-0">
              <Mic className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 dir="rtl" style={{ unicodeBidi: 'plaintext' }} className="text-sm font-black text-white flex items-center gap-1.5 leading-tight">
                <GripHorizontal className="w-3.5 h-3.5 text-[#F5D061]/75 shrink-0" />
                <span className="truncate">المساعد الذكي الشامل</span>
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-mono font-bold shrink-0 ${
                    isOnline ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                  }`}
                >
                  <Wifi className="w-2.5 h-2.5" />
                  {isOnline ? 'GEMINI LIVE' : 'OFFLINE STAGE'}
                </span>
              </h2>
              <p dir="rtl" className="text-[10px] text-amber-200/80 truncate" style={{ unicodeBidi: 'plaintext' }}>
                اسحب الشريط لتحريك النافذة · Gemini + Offline
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">

            <button
              type="button"
              onClick={() => setVoiceLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
              className="px-2 py-1 rounded-lg border bg-[#000000] border-[#F5D061]/40 text-[#F5D061] text-[10px] font-bold transition-all"
              title="تبديل لغة الميكروفون (عربي / إنجليزي)"
            >
              {voiceLang === 'ar' ? 'عربي' : 'EN'}
            </button>

            <button
              type="button"
              onClick={() => {
                setIsSpeakingEnabled((prev) => {
                  if (prev && typeof window !== 'undefined' && 'speechSynthesis' in window) {
                    try {
                      window.speechSynthesis.cancel();
                    } catch {}
                  }
                  return !prev;
                });
              }}
              className={`p-1.5 rounded-lg border transition-all ${
                isSpeakingEnabled
                  ? 'bg-[#F5D061]/20 border-[#F5D061]/50 text-[#F5D061]'
                  : 'bg-neutral-800 border-neutral-700 text-neutral-400'
              }`}
              title={isSpeakingEnabled ? 'إيقاف الرد الصوتي' : 'تفعيل الرد الصوتي'}
            >
              {isSpeakingEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={handleClose}
              className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/5 transition-colors"
              aria-label="إغلاق"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* API Key Modal Overlay */}


        {/* Chat Messages */}
        <div ref={chatScrollRef} className="flex-1 min-h-0 overflow-y-auto p-3.5 space-y-3 text-xs">
          {messages.map((m) => {
            const isUser = m.sender === 'user';
            const msgDir = detectMessageLanguage(m.text) === 'ar' ? 'rtl' : 'ltr';
            return (
              <div key={m.id} className={`flex gap-2.5 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
                <div
                  className={`w-7 h-7 rounded-xl flex items-center justify-center shrink-0 ${
                    isUser ? 'bg-[#38BDF8]/20 text-[#38BDF8]' : 'bg-[#F5D061]/20 text-[#F5D061]'
                  }`}
                >
                  {isUser ? <User className="w-3.5 h-3.5" /> : <Bot className="w-3.5 h-3.5" />}
                </div>

                <div
                  dir={msgDir}
                  style={{ unicodeBidi: 'plaintext' }}
                  className={`max-w-[82%] p-3 rounded-2xl shadow-md leading-relaxed ${
                    isUser
                      ? 'bg-[#14233C] text-white border border-[#38BDF8]/30 rounded-ee-none'
                      : 'bg-[#12141C] text-neutral-200 border border-neutral-800 rounded-es-none'
                  }`}
                >
                  {m.attachment && (
                    <div className="mb-2">
                      {m.attachment.kind === 'image' && m.attachment.previewUrl ? (
                        <img
                          src={m.attachment.previewUrl}
                          alt={m.attachment.fileName}
                          className="max-h-36 w-auto rounded-xl border border-white/15 object-cover mb-1"
                        />
                      ) : m.attachment.kind === 'video' && m.attachment.previewUrl ? (
                        <video
                          src={m.attachment.previewUrl}
                          controls
                          playsInline
                          className="max-h-36 w-full rounded-xl border border-white/15 bg-black mb-1"
                        />
                      ) : null}
                      <div className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-black/40 border border-white/15 text-[10px] text-[#FDE68A]">
                        <span>{m.attachment.badgeText}</span>
                      </div>
                    </div>
                  )}
                  <p className="whitespace-pre-wrap" style={{ unicodeBidi: 'plaintext' }}>
                    {m.text}
                  </p>

                  <span className="text-[9px] text-neutral-500 mt-1 block text-start">{m.timestamp}</span>
                </div>
              </div>
            );
          })}

          {isLoading && (
            <div className="flex gap-2.5 items-center text-neutral-400 text-xs py-2">
              <div className="w-7 h-7 rounded-xl bg-[#F5D061]/20 text-[#F5D061] flex items-center justify-center shrink-0">
                <Bot className="w-3.5 h-3.5" />
              </div>
              <div className="bg-[#12141C] border border-neutral-800 px-3 py-2 rounded-xl flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#F5D061]" />
                <span>جاري الفحص والتحضير والرد...</span>
              </div>
            </div>
          )}
        </div>

        {/* Hidden Native Media & File Pickers */}
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleFilePicked(e, 'image')}
        />
        <input
          ref={videoInputRef}
          type="file"
          accept="video/*"
          className="hidden"
          onChange={(e) => void handleFilePicked(e, 'video')}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept="*/*"
          className="hidden"
          onChange={(e) => void handleFilePicked(e, 'auto')}
        />

        {/* Attachment Preview Tray */}
        {(isPreparingAttachment || attachmentError || pendingAttachment) && (
          <div
            dir="rtl"
            style={{ unicodeBidi: 'plaintext' }}
            className="px-3 py-2 bg-[#0C0F18] border-t border-[#F5D061]/25 shrink-0"
          >
            {isPreparingAttachment && (
              <div className="flex items-center gap-2 text-[11px] text-[#F5D061]">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>جاري قراءة وفحص الملف المختار...</span>
              </div>
            )}

            {attachmentError && !isPreparingAttachment && (
              <div className="flex items-center justify-between gap-2 text-[11px] text-rose-300 bg-rose-950/40 border border-rose-500/35 rounded-xl px-2.5 py-1.5">
                <span className="truncate">{attachmentError}</span>
                <button
                  type="button"
                  onClick={() => setAttachmentError(null)}
                  className="p-0.5 rounded-md hover:bg-white/10 text-rose-200 shrink-0"
                  aria-label="إغلاق التنبيه"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {pendingAttachment && !isPreparingAttachment && (
              <div className="flex items-center justify-between gap-2.5 bg-[#121624] border border-[#F5D061]/40 rounded-xl p-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  {pendingAttachment.kind === 'image' && pendingAttachment.previewUrl ? (
                    <img
                      src={pendingAttachment.previewUrl}
                      alt={pendingAttachment.fileName}
                      className="w-11 h-11 rounded-lg object-cover border border-white/15 shrink-0"
                    />
                  ) : pendingAttachment.kind === 'video' && pendingAttachment.previewUrl ? (
                    <div className="w-11 h-11 rounded-lg bg-black border border-[#38BDF8]/40 flex items-center justify-center text-[#38BDF8] shrink-0 overflow-hidden relative">
                      <video
                        src={pendingAttachment.previewUrl}
                        muted
                        playsInline
                        className="w-full h-full object-cover opacity-80"
                      />
                      <Film className="w-4 h-4 absolute text-white drop-shadow" />
                    </div>
                  ) : pendingAttachment.kind === 'audio' ? (
                    <div className="w-10 h-10 rounded-lg bg-emerald-500/15 border border-emerald-400/40 flex items-center justify-center text-emerald-300 shrink-0">
                      <FileAudio className="w-5 h-5" />
                    </div>
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-[#F5D061]/15 border border-[#F5D061]/45 flex items-center justify-center text-[#F5D061] shrink-0">
                      <FileCode2 className="w-5 h-5" />
                    </div>
                  )}

                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-white truncate">
                      {pendingAttachment.fileName}
                    </div>
                    <div className="text-[10px] text-amber-200/85 truncate">
                      {pendingAttachment.fileAnalysisReport
                        ? pendingAttachment.fileAnalysisReport.summaryLinesAr[0] || pendingAttachment.badgeText
                        : pendingAttachment.badgeText}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => clearPendingAttachment(true)}
                  className="w-7 h-7 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 border border-rose-500/40 text-rose-200 flex items-center justify-center shrink-0 transition-colors"
                  title="إلغاء المرفق"
                  aria-label="إلغاء المرفق"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* 3 Multimodal Media & Synth File Analyzer Buttons */}
        <div
          dir="rtl"
          style={{ unicodeBidi: 'plaintext', pointerEvents: 'auto' }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="px-3 py-1.5 bg-[#08090E] border-t border-[#1E2230] grid grid-cols-3 gap-1.5 text-[11px] shrink-0"
        >
          <button
            type="button"
            disabled={isLoading || isPreparingAttachment}
            onClick={() => imageInputRef.current?.click()}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#111625] hover:bg-[#192238] text-[#BAE6FD] border border-[#38BDF8]/35 font-bold whitespace-nowrap active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
          >
            <span>📷 صورة</span>
          </button>

          <button
            type="button"
            disabled={isLoading || isPreparingAttachment}
            onClick={() => videoInputRef.current?.click()}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#151326] hover:bg-[#201C3B] text-purple-200 border border-purple-400/35 font-bold whitespace-nowrap active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
          >
            <span>🎬 فيديو</span>
          </button>

          <button
            type="button"
            disabled={isLoading || isPreparingAttachment}
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center justify-center gap-1 px-2 py-1.5 rounded-xl bg-[#19150B] hover:bg-[#261F10] text-[#FDE68A] border border-[#F5D061]/40 font-bold whitespace-nowrap active:scale-95 disabled:opacity-50 transition-all cursor-pointer"
          >
            <span>📂 فحص ملف</span>
          </button>
        </div>

        {/* Input & Mic Bar (Pinned, high z-index, black + gold border) */}
        <div
          style={{ pointerEvents: 'auto' }}
          onPointerDown={(e) => e.stopPropagation()}
          onTouchStart={(e) => e.stopPropagation()}
          className="relative z-30 p-3 bg-[#050608] border-t border-[#F5D061]/30 shrink-0"
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSendMessage();
            }}
            style={{ pointerEvents: 'auto' }}
            className="flex items-center gap-2"
          >
            <button
              type="button"
              onClick={() => handleStartListening(false)}
              className={`p-2.5 rounded-xl border transition-all active:scale-95 shrink-0 cursor-pointer ${
                isListening
                  ? 'bg-rose-600 border-rose-400 text-white animate-pulse shadow-[0_0_15px_rgba(244,63,94,0.7)]'
                  : 'bg-[#000000] border-[#F5D061]/70 text-[#F5D061] hover:bg-[#17150C]'
              }`}
              title={isAr ? 'التحدث بالصوت' : 'Speak Command'}
              aria-label={isAr ? 'التحدث بالصوت' : 'Speak Command'}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>

            <input
              ref={inputRef}
              type="text"
              dir="auto"
              enterKeyHint="send"
              autoComplete="off"
              data-no-taptic="true"
              style={{
                unicodeBidi: 'plaintext',
                pointerEvents: 'auto',
                userSelect: 'text',
                WebkitUserSelect: 'text',
                zIndex: 40,
                position: 'relative',
              }}
              value={inputText}
              onChange={(e) => setInputText(e.target.value)}
              onClick={() => inputRef.current?.focus()}
              placeholder="اكتب سؤالك، ارفع صورة أو ملف، أو اطلب أمراً..."
              className="flex-1 min-w-0 bg-[#000000] text-white text-sm font-medium placeholder:text-neutral-400 border-2 border-[#F5D061]/80 focus:border-[#FDE047] rounded-xl px-3.5 py-2.5 outline-none shadow-[0_0_12px_rgba(245,208,97,0.16)] transition-all select-text pointer-events-auto"
            />

            <button
              type="submit"
              disabled={(!inputText.trim() && !pendingAttachment) || isLoading || isPreparingAttachment}
              className="px-3.5 py-2.5 rounded-xl bg-[#F5D061] hover:bg-amber-300 text-[#0B0D12] font-black text-xs disabled:opacity-45 transition-all active:scale-95 shrink-0 cursor-pointer flex items-center gap-1 shadow-[0_0_12px_rgba(245,208,97,0.3)]"
              aria-label="إرسال"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">إرسال</span>
            </button>
          </form>

          {isListening && (
            <div className="text-[10px] text-[#F5D061] text-center mt-1.5 animate-pulse">
              جاري الاستماع لصوتك الآن...
            </div>
          )}

          {voiceStatusNote && !isListening && (
            <div className="text-[10px] text-amber-300/90 text-center mt-1.5" style={{ unicodeBidi: 'plaintext' }}>
              {voiceStatusNote}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
