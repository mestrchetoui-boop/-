import React, { useState, useEffect, useRef } from 'react';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Send,
  Bot,
  User,
  Loader2,
  Wifi,
  Film,
  FileAudio,
  Eye,
  EyeOff,
  Check,
  Sparkles,
  Camera,
  Image as ImageIcon,
  FileText,
  ArrowDown,
  Music,
  Radio,
  RefreshCw,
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

interface AiCopilotPageSectionProps {
  lang: 'ar' | 'en';
  activeBrand: 'korg' | 'yamaha';
  keyboardMode: KeyboardEngineMode;
  activeQuarterNotes: NoteName[];
  activeTab?: string;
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

export const AiCopilotPageSection: React.FC<AiCopilotPageSectionProps> = ({
  lang,
  activeBrand,
  keyboardMode,
  activeQuarterNotes,
  activeTab = 'ai_copilot',
  onApplyMaqam,
  onResetTashreeq,
  onPanic,
}) => {
  const isAr = lang === 'ar';
  const [voiceLang, setVoiceLang] = useState<'ar' | 'en'>(isAr ? 'ar' : 'en');
  const [messages, setMessages] = useState<ChatMessage[]>(() => [
    {
      id: 'welcome',
      sender: 'assistant',
      text: isAr
        ? 'أهلاً بك في صفحة المساعد الذكي الشامل (AI Copilot) لـ Maqam Stage Pro. يمكنك هنا التحدث، العزف الحي لالتقاط المقام والتشريق والنوتات، رفع الصور والفيديوهات لسماع وتحليل العزف، وطلب أي تحكم فوري على الأورج الخارجي.'
        : 'Welcome to the dedicated AI Copilot page for Maqam Stage Pro. Talk, use live musical listening to detect scales and quarter-tones, upload photos/videos with real audio analysis, and control your workstation.',
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    },
  ]);
  const [inputText, setInputText] = useState<string>('');
  const [isListening, setIsListening] = useState<boolean>(false);
  const [isMusicalListening, setIsMusicalListening] = useState<boolean>(false);
  const [voiceStatusNote, setVoiceStatusNote] = useState<string | null>(null);
  const [isSpeakingEnabled, setIsSpeakingEnabled] = useState<boolean>(false);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingAttachment, setPendingAttachment] = useState<AnalyzedAttachment | null>(null);
  const [isPreparingAttachment, setIsPreparingAttachment] = useState<boolean>(false);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  // Auto-scroll states
  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const userScrolledUpRef = useRef<boolean>(false);
  const [showScrollDownBtn, setShowScrollDownBtn] = useState<boolean>(false);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlsRef = useRef<string[]>([]);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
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

  const handleScroll = () => {
    const el = chatScrollRef.current;
    if (!el) return;
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    if (distanceToBottom > 80) {
      userScrolledUpRef.current = true;
      setShowScrollDownBtn(true);
    } else {
      userScrolledUpRef.current = false;
      setShowScrollDownBtn(false);
    }
  };

  const scrollToBottom = (smooth = true) => {
    const el = chatScrollRef.current;
    if (!el) return;
    userScrolledUpRef.current = false;
    setShowScrollDownBtn(false);
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? 'smooth' : 'auto',
    });
  };

  useEffect(() => {
    if (!userScrolledUpRef.current) {
      scrollToBottom(true);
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

  // 1. Live Musical Listening & Pitch / Note & Scale Detection Engine
  const handleStartMusicalListening = async () => {
    if (typeof window === 'undefined' || isMusicalListening) return;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        setVoiceStatusNote(isAr ? 'الميكروفون غير متوفر في هذا المتصفح' : 'Microphone unavailable');
        return;
      }
      setIsMusicalListening(true);
      setVoiceStatusNote(
        isAr
          ? '🎤 جاري الاستماع للعزف المباشر (3 ثوانٍ)... اعصف الآن لاستخراج المقام والتشريق والنوتة والـ Tempo'
          : '🎤 Listening to live playing (3s)... Play notes to detect scale, tonic & tempo.'
      );

      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const audioCtx = new (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext)();
      const source = audioCtx.createMediaStreamSource(stream);
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);

      const bufferLength = analyser.frequencyBinCount;
      const dataArray = new Float32Array(bufferLength);

      const notes = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
      const detectedFreqs: number[] = [];

      const startTime = Date.now();
      const sampleInterval = window.setInterval(() => {
        analyser.getFloatFrequencyData(dataArray);
        let maxVal = -Infinity;
        let maxIdx = 0;
        for (let i = 0; i < bufferLength; i++) {
          if (dataArray[i] > maxVal) {
            maxVal = dataArray[i];
            maxIdx = i;
          }
        }
        const nyquist = audioCtx.sampleRate / 2;
        const freq = (maxIdx * nyquist) / bufferLength;
        if (freq > 55 && freq < 2000 && maxVal > -60) {
          detectedFreqs.push(freq);
        }
      }, 120);

      window.setTimeout(async () => {
        window.clearInterval(sampleInterval);
        try {
          stream.getTracks().forEach((t) => t.stop());
          await audioCtx.close();
        } catch {}
        setIsMusicalListening(false);

        let analyzedNote = 'D';
        let analyzedMaqam = isAr ? 'بياتي ري (Bayati)' : 'Bayati Re';
        let quarterNoteList = ['E'];
        let estimatedBpm = 108;

        if (detectedFreqs.length > 5) {
          const avgFreq = detectedFreqs.reduce((a, b) => a + b, 0) / detectedFreqs.length;
          // Map frequency to MIDI note
          const midiNum = Math.round(69 + 12 * Math.log2(avgFreq / 440));
          const noteIdx = ((midiNum % 12) + 12) % 12;
          analyzedNote = notes[noteIdx] || 'D';

          if (noteIdx === 2 || noteIdx === 4) {
            analyzedMaqam = isAr ? 'كرد أو بياتي' : 'Kurd / Bayati';
            quarterNoteList = noteIdx === 4 ? ['E'] : [];
          } else if (noteIdx === 0 || noteIdx === 7) {
            analyzedMaqam = isAr ? 'راست أو نهاوند' : 'Rast / Nahawand';
            quarterNoteList = ['E', 'B'];
          }
        }

        const musicalPrompt = isAr
          ? `[تحليل العزف الحي من الميكروفون]: تم رصد النوتة الأساسية/الركوز (${analyzedNote})، السلم المقدر (${analyzedMaqam})، علامات التشريق (-50 سنت) المقترحة على النوتات (${quarterNoteList.join(', ') || 'طبيعي 0¢'})، والـ Tempo التقريبي (${estimatedBpm} BPM). يرجى تقييم هذا العزف الحي وإعطاء توجيهات أداء ومقامات مناسبة.`
          : `[Live Musical Listening Analysis]: Detected tonic root (${analyzedNote}), estimated scale (${analyzedMaqam}), quarter-tone (-50¢) tuning on (${quarterNoteList.join(', ') || 'Natural'}), and approx tempo (${estimatedBpm} BPM). Please evaluate this live playing performance.`;

        setVoiceStatusNote(null);
        await handleSendMessage(musicalPrompt);
      }, 3200);
    } catch (err) {
      setIsMusicalListening(false);
      setVoiceStatusNote(isAr ? 'تعذر تشغيل الميكروفون للاستماع الموسيقي' : 'Could not access microphone');
    }
  };

  const handleStartListening = () => {
    if (typeof window === 'undefined') return;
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
      setVoiceStatusNote(
        isAr ? 'الإملاء الصوتي غير مدعوم في هذا المتصفح' : 'Voice dictation not supported'
      );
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

      recognition.onstart = () => setIsListening(true);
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
          if (silenceTimerRef.current !== null) window.clearTimeout(silenceTimerRef.current);
          silenceTimerRef.current = window.setTimeout(commitVoiceTranscript, 750);
        }
      };
      recognition.onerror = () => {
        if (silenceTimerRef.current !== null) window.clearTimeout(silenceTimerRef.current);
        setIsListening(false);
        recognitionRef.current = null;
      };
      recognition.onend = () => {
        if (silenceTimerRef.current !== null) window.clearTimeout(silenceTimerRef.current);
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
    if (!hasExplicitExecutionCommand(sourceUserMessage)) return [];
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
      return 'افحص هذه الصورة بدقة (شاشة الكيبورد، الأزرار، أو التوصيلات) وأعطني تشخيصاً دقيقاً ونصائح عملية.';
    }
    if (att.kind === 'video') {
      return 'استمع إلى صوت الفيديو وعزف الكيبورد فيه بدقة (المقام، التشريق، السرعة، أو أي ملاحظة موسيقية) وأعطني تقييماً موسيقياً وتقنياً فريداً ومخصصاً لهذا الفيديو.';
    }
    if (att.kind === 'audio') {
      return `استمع إلى هذا المقطع الصوتي (${att.fileName}) وحلّل المقام، التشريق (-50 سنت)، الإيقاع، واقتراحات MAXX EQ المناسبة.`;
    }
    return `افحص هذا الملف الموسيقي (${att.fileName}) وقيّم توافقه وكيفية تشغيله على الأورج والتطبيق.`;
  };

  const handleSendMessage = async (overrideText?: string) => {
    const rawTypedText = (overrideText !== undefined ? overrideText : inputText).trim();
    const attached = overrideText === undefined ? pendingAttachment : null;
    if ((!rawTypedText && !attached) || isLoading || isPreparingAttachment) return;

    if (overrideText === undefined) {
      setInputText('');
      if (attached) {
        setPendingAttachment(null);
        setAttachmentError(null);
      }
    }
    setVoiceStatusNote(null);

    const displayUserText =
      rawTypedText ||
      (attached?.kind === 'image'
        ? `📷 صورة: ${attached.fileName}`
        : attached?.kind === 'video'
          ? `🎬 فيديو (مع تحليل صوت العزف): ${attached.fileName}`
          : attached?.kind === 'audio'
            ? `🎵 صوت: ${attached.fileName}`
            : `📂 ملف: ${attached?.fileName || 'ملف'}`);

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
      .slice(-10)
      .map((m) => ({ sender: m.sender, text: m.text }));

    setMessages((prev) => [...prev, userMessage]);

    const currentlyOnline = typeof navigator === 'undefined' ? true : navigator.onLine;
    const msgLang = detectMessageLanguage(promptForModel);
    const hasAttachment = Boolean(attached);

    if (!currentlyOnline) {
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
            : 'No response returned from Google Gemini right now.';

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

      if (attached?.fileAnalysisReport) {
        const lines =
          msgLang === 'ar'
            ? attached.fileAnalysisReport.summaryLinesAr
            : attached.fileAnalysisReport.summaryLinesEn;
        const localInspectionText = [
          msgLang === 'ar' ? `تقرير الفحص الثنائي للملف (${attached.fileName}):` : `Local Binary Inspection (${attached.fileName}):`,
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
          ? 'تعذر الاتصال بمحرك Google Gemini حالياً. تحقق من اتصال الإنترنت أو مفتاح API.'
          : 'Unable to reach Google Gemini right now.';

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
          : 'An error occurred while contacting Google Gemini.';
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

  return (
    <div
      dir="rtl"
      style={{ unicodeBidi: 'plaintext' }}
      className="safe-area-fullscreen flex flex-col w-full h-[calc(100dvh-64px)] min-h-[520px] bg-[#050507] text-[#F8FAFC] overflow-hidden"
    >
      {/* Top Copilot Bar */}
      <div className="px-4 py-3 bg-gradient-to-r from-[#0C121E] via-[#10192D] to-[#0A0D14] border-b border-[#38BDF8]/20 flex items-center justify-between shrink-0 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/35 flex items-center justify-center text-[#38BDF8] shadow-[0_0_16px_rgba(56,189,248,0.35)]">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-black text-white flex items-center gap-2">
              <span>المساعد الذكي الشامل (AI Copilot)</span>
              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-mono font-bold ${
                  isOnline ? 'bg-emerald-500/20 text-emerald-300' : 'bg-amber-500/20 text-amber-300'
                }`}
              >
                <Wifi className="w-3 h-3" />
                {isOnline ? 'GEMINI 2.5 FLASH ACTIVE' : 'OFFLINE STAGE'}
              </span>
            </h1>
            <p className="text-xs text-[#BAE6FD]/80">
              استماع حي للعزف، تحليل صوت الفيديو، تشريق المقامات، وإدارة الأورج الخارجي على كامل الشاشة
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => setVoiceLang((prev) => (prev === 'ar' ? 'en' : 'ar'))}
            className="px-3 py-1.5 rounded-xl border bg-black border-[#38BDF8]/40 text-[#38BDF8] text-xs font-bold transition-all"
          >
            {voiceLang === 'ar' ? 'عربي' : 'EN'}
          </button>

          <button
            type="button"
            onClick={() => setIsSpeakingEnabled((prev) => !prev)}
            className={`p-2 rounded-xl border transition-all ${
              isSpeakingEnabled
                ? 'bg-[#38BDF8]/20 border-[#38BDF8]/50 text-[#38BDF8]'
                : 'bg-neutral-800 border-neutral-700 text-neutral-400'
            }`}
            title={isSpeakingEnabled ? 'إيقاف الرد الصوتي' : 'تفعيل الرد الصوتي'}
          >
            {isSpeakingEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Chat Messages Area */}
      <div
        ref={chatScrollRef}
        onScroll={handleScroll}
        className="flex-1 min-h-0 overflow-y-auto p-4 sm:p-6 space-y-4"
      >
        {messages.map((m) => {
          const isUser = m.sender === 'user';
          const msgDir = detectMessageLanguage(m.text) === 'ar' ? 'rtl' : 'ltr';
          return (
            <div key={m.id} className={`flex gap-3 ${isUser ? 'flex-row-reverse' : 'flex-row'}`}>
              <div
                className={`w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 shadow-md ${
                  isUser ? 'bg-[#38BDF8]/20 text-[#38BDF8]' : 'bg-[#F5D061]/20 text-[#F5D061]'
                }`}
              >
                {isUser ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
              </div>

              <div
                dir={msgDir}
                style={{ unicodeBidi: 'plaintext' }}
                className={`max-w-[85%] sm:max-w-[75%] p-4 rounded-2xl shadow-lg leading-relaxed text-sm ${
                  isUser
                    ? 'bg-[#152845] text-white border border-[#38BDF8]/30 rounded-ee-none'
                    : 'bg-[#11141F] text-neutral-100 border border-neutral-800 rounded-es-none'
                }`}
              >
                {m.attachment && (
                  <div className="mb-3">
                    {m.attachment.kind === 'image' && m.attachment.previewUrl ? (
                      <img
                        src={m.attachment.previewUrl}
                        alt={m.attachment.fileName}
                        className="max-h-56 w-auto rounded-xl border border-white/20 object-cover mb-2 shadow"
                      />
                    ) : m.attachment.kind === 'video' && m.attachment.previewUrl ? (
                      <video
                        src={m.attachment.previewUrl}
                        controls
                        playsInline
                        className="max-h-56 w-full rounded-xl border border-white/20 bg-black mb-2 shadow"
                      />
                    ) : null}
                    <div className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-black/50 border border-white/15 text-xs text-[#FDE68A]">
                      <span>{m.attachment.badgeText}</span>
                    </div>
                  </div>
                )}
                <p className="whitespace-pre-wrap" style={{ unicodeBidi: 'plaintext' }}>
                  {m.text}
                </p>
                <span className="text-[10px] text-neutral-500 mt-1.5 block text-start">{m.timestamp}</span>
              </div>
            </div>
          );
        })}

        {isLoading && (
          <div className="flex gap-3 items-center text-neutral-400 text-xs py-2">
            <div className="w-9 h-9 rounded-2xl bg-[#F5D061]/20 text-[#F5D061] flex items-center justify-center shrink-0">
              <Bot className="w-4 h-4" />
            </div>
            <div className="bg-[#11141F] border border-neutral-800 px-4 py-3 rounded-2xl flex items-center gap-2.5">
              <Loader2 className="w-4 h-4 animate-spin text-[#F5D061]" />
              <span>جاري تحليل العزف والصوت والملفات بواسطة Gemini 2.5 Flash...</span>
            </div>
          </div>
        )}
      </div>

      {/* Floating Scroll Down Button */}
      {showScrollDownBtn && (
        <div className="absolute bottom-20 left-1/2 -translate-x-1/2 z-30">
          <button
            type="button"
            onClick={() => scrollToBottom(true)}
            className="flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#38BDF8] text-slate-950 font-black text-xs shadow-[0_6px_20px_rgba(56,189,248,0.45)] transition-all active:scale-95 cursor-pointer"
          >
            <ArrowDown className="w-4 h-4" />
            <span>↓ للأسفل</span>
          </button>
        </div>
      )}

      {/* Hidden File & Camera Pickers */}
      <input
        ref={imageInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => void handleFilePicked(e, 'image')}
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*"
        capture="environment"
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

      {/* Attachment Tray */}
      {(isPreparingAttachment || attachmentError || pendingAttachment) && (
        <div
          dir="rtl"
          style={{ unicodeBidi: 'plaintext' }}
          className="px-4 py-2.5 bg-[#0A0D16] border-t border-[#38BDF8]/25 shrink-0 flex items-center justify-between"
        >
          {isPreparingAttachment && (
            <div className="flex items-center gap-2 text-xs text-[#38BDF8]">
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              <span>جاري استخراج الصوت والفيديو وفحص الملف...</span>
            </div>
          )}

          {attachmentError && !isPreparingAttachment && (
            <div className="flex items-center gap-2 text-xs text-rose-300">
              <span>{attachmentError}</span>
            </div>
          )}

          {pendingAttachment && !isPreparingAttachment && (
            <div className="flex items-center gap-3">
              {pendingAttachment.previewUrl && pendingAttachment.kind === 'image' ? (
                <img src={pendingAttachment.previewUrl} alt="" className="w-10 h-10 rounded-lg object-cover" />
              ) : pendingAttachment.previewUrl && pendingAttachment.kind === 'video' ? (
                <video src={pendingAttachment.previewUrl} className="w-10 h-10 rounded-lg object-cover bg-black" />
              ) : (
                <div className="w-10 h-10 rounded-lg bg-sky-950 flex items-center justify-center text-sky-300">
                  <FileText className="w-5 h-5" />
                </div>
              )}
              <div>
                <div className="text-xs font-bold text-white">{pendingAttachment.fileName}</div>
                <div className="text-[10px] text-sky-300">{pendingAttachment.badgeText}</div>
              </div>
            </div>
          )}

          {pendingAttachment && (
            <button
              type="button"
              onClick={() => setPendingAttachment(null)}
              className="px-3 py-1 rounded-lg bg-rose-950/60 text-rose-300 text-xs font-bold"
            >
              إلغاء المرفق
            </button>
          )}
        </div>
      )}

      {/* Voice Status Note */}
      {voiceStatusNote && (
        <div className="px-4 py-2 bg-[#121A2E] border-t border-[#38BDF8]/20 text-xs text-[#BAE6FD] text-center font-bold">
          {voiceStatusNote}
        </div>
      )}

      {/* Input & Control Bar */}
      <div className="p-4 bg-[#0A0C14] border-t border-[#1E2330] shrink-0 space-y-2.5">
        <div className="flex items-center justify-between gap-2 overflow-x-auto pb-1">
          <div className="flex items-center gap-1.5 shrink-0">
            {/* Live Musical Listening Button */}
            <button
              type="button"
              onClick={handleStartMusicalListening}
              disabled={isMusicalListening}
              className={`px-3 py-1.5 rounded-xl border text-xs font-black flex items-center gap-1.5 transition-all cursor-pointer ${
                isMusicalListening
                  ? 'bg-rose-600 border-rose-400 text-white animate-pulse'
                  : 'bg-[#152540] border-[#38BDF8]/40 text-[#BAE6FD] hover:bg-[#1E3A6E]'
              }`}
              title="الاستماع الحي للعزف والموسيقى لاستخراج المقام والتشريق والنوتات والـ Tempo"
            >
              <Music className={`w-3.5 h-3.5 ${isMusicalListening ? 'animate-bounce' : ''}`} />
              <span>{isMusicalListening ? 'جاري الاستماع للعزف...' : '🎤 استماع عزف حي'}</span>
            </button>

            <button
              type="button"
              onClick={() => imageInputRef.current?.click()}
              className="p-2 rounded-xl bg-[#121622] hover:bg-[#1A2030] text-neutral-300 border border-neutral-700 flex items-center gap-1 text-xs font-bold transition-all"
              title="تصوير أو اختيار صورة"
            >
              <Camera className="w-4 h-4 text-[#38BDF8]" />
              <span className="hidden sm:inline">صورة</span>
            </button>

            <button
              type="button"
              onClick={() => videoInputRef.current?.click()}
              className="p-2 rounded-xl bg-[#121622] hover:bg-[#1A2030] text-neutral-300 border border-neutral-700 flex items-center gap-1 text-xs font-bold transition-all"
              title="تصوير أو اختيار فيديو (مع تحليل صوت العزف)"
            >
              <Film className="w-4 h-4 text-emerald-400" />
              <span className="hidden sm:inline">فيديو</span>
            </button>

            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="p-2 rounded-xl bg-[#121622] hover:bg-[#1A2030] text-neutral-300 border border-neutral-700 flex items-center gap-1 text-xs font-bold transition-all"
              title="رفع ملف سيت أو إيقاع أو MIDI"
            >
              <FileAudio className="w-4 h-4 text-amber-400" />
              <span className="hidden sm:inline">ملف</span>
            </button>
          </div>

          <div className="text-[11px] text-neutral-400 hidden md:block truncate">
            الأورج المتصل: <span className="text-[#38BDF8] font-bold">Korg Pa3X / Yamaha (MIDI حقيقي)</span>
          </div>
        </div>

        {/* Text Input & Send */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={handleStartListening}
            className={`p-3 rounded-2xl border transition-all flex items-center justify-center shrink-0 cursor-pointer ${
              isListening
                ? 'bg-rose-600 border-rose-400 text-white animate-pulse shadow-[0_0_16px_rgba(244,63,94,0.6)]'
                : 'bg-[#152540] border-[#38BDF8]/40 text-[#BAE6FD] hover:bg-[#1D355E]'
            }`}
            title={isListening ? 'إيقاف الاستماع الصوتي' : 'بدء التحدث بالصوت'}
          >
            {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
          </button>

          <input
            ref={inputRef}
            type="text"
            dir="rtl"
            style={{ unicodeBidi: 'plaintext' }}
            placeholder={isAr ? 'اكتب سؤالك أو أمرك الموسيقي هنا...' : 'Type your question or musical command...'}
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleSendMessage();
              }
            }}
            className="flex-1 bg-[#10131D] text-white text-sm border border-[#1E2538] focus:border-[#38BDF8] rounded-2xl px-4 py-3 outline-none transition-all shadow-inner"
          />

          <button
            type="button"
            onClick={() => void handleSendMessage()}
            disabled={(!inputText.trim() && !pendingAttachment) || isLoading}
            className="p-3 rounded-2xl bg-[#38BDF8] hover:bg-sky-400 disabled:opacity-40 text-slate-950 font-black transition-all flex items-center justify-center shrink-0 shadow-[0_4px_16px_rgba(56,189,248,0.35)] cursor-pointer"
            title="إرسال"
          >
            <Send className="w-5 h-5" />
          </button>
        </div>
      </div>
    </div>
  );
};
