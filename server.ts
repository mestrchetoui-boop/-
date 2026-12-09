import 'dotenv/config';
import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI, Type, FunctionDeclaration } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PRIMARY_GEMINI_MODEL = 'gemini-2.5-flash';
const FALLBACK_GEMINI_MODEL = 'gemini-4-hydrogen';

function isValidKey(k?: string): boolean {
  if (!k || typeof k !== 'string') return false;
  const t = k.trim();
  return t.length >= 20 && t !== 'MY_GEMINI_API_KEY' && t !== 'YOUR_API_KEY' && !t.includes('...') && t !== 'AIzaSy...';
}

function createGeminiClient(reqApiKey?: string): GoogleGenAI {
  const apiKey =
    (isValidKey(reqApiKey) ? reqApiKey!.trim() : '') ||
    (isValidKey(process.env.GEMINI_API_KEY) ? process.env.GEMINI_API_KEY!.trim() : '') ||
    (isValidKey(process.env.API_KEY) ? process.env.API_KEY!.trim() : '') ||
    '';

  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server or request.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const copilotTools: FunctionDeclaration[] = [
  {
    name: 'executeAppCommand',
    description:
      'Executes a real live MIDI or UI control action inside Maqam Stage Pro. Call this ONLY when the user explicitly commands/requests changing or controlling something (loading a sound/style, applying a maqam/tabaa/quarter-tone, changing mixer volume/mute/pan, applying MAXX EQ/mastering/Restore FX/filters, transport start/stop/fill/variation/break/intro/ending, transpose/octave/tempo, opening a tab, starting/stopping recording, panic, or MIDI clean). NEVER call this for informational questions, explanations, comparisons, or casual conversation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        category: {
          type: Type.STRING,
          description:
            'Action category: "sound" | "style" | "maqam" | "quarter_tones" | "reset_tashreeq" | "mixer" | "mastering" | "effects" | "restore_fx" | "filter" | "transport" | "transpose" | "octave" | "tempo" | "navigate" | "recorder" | "panic" | "clean_midi".',
        },
        query: {
          type: Type.STRING,
          description:
            'Name or keyword for sound, style, maqam/tabaa (e.g., "Bayati", "Rast", "Dhil", "Mazmoum", "Isbaein", "Fezzani", "Saba", "Hijaz", "Kurd", "Nahawand", "Ajam"), mastering preset ("pa4x_live_stage", "oriental_taqasim", "rai_club_bass", "vocal_clarity", "hall_compensate", "default_preset"), or page tab ("stage", "tashreeq", "pitch", "karaoke", "bass", "breath", "effects", "pa_manager", "settings").',
        },
        bankNumber: {
          type: Type.INTEGER,
          description: 'Optional 0-based bank number (0..7) for sounds or 1-based page number (1..8) for stage banks.',
        },
        performanceNumber: {
          type: Type.INTEGER,
          description: 'Optional 1-based slot/user number inside the bank (1..8).',
        },
        notes: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: 'Note names for quarter-tone tuning (-50 cents), e.g. ["E", "B"] or ["D"]. Allowed: C, C#, D, D#, E, F, F#, G, G#, A, A#, B.',
        },
        quarterMode: {
          type: Type.STRING,
          description: 'For quarter_tones: "replace" (default), "add", or "remove".',
        },
        rootNote: {
          type: Type.STRING,
          description: 'Optional root note for a maqam (C, C#, D, D#, E, F, F#, G, G#, A, A#, B).',
        },
        track: {
          type: Type.STRING,
          description: 'Mixer track: "upper1" | "upper2" | "upper3" | "lower" | "bass" | "rhythm".',
        },
        action: {
          type: Type.STRING,
          description:
            'Sub-action: for sound ("load" | "next_sound" | "prev_sound"), mixer ("set_volume" | "mute" | "unmute" | "pan" | "reset_mixer"), transport ("start" | "stop" | "break" | "fill" | "variation" | "intro" | "ending"), effects ("dry" | "set_effects"), recorder ("start_rec" | "stop_rec").',
        },
        value: {
          type: Type.NUMBER,
          description:
            'Numeric value: volume percentage (0..100), pan (0..127; 18=left, 64=center, 110=right), transpose (-12..12), octave (-2..2), tempo BPM (40..240), variation/fill/intro/ending index (1..4), reverb % (0..100), or filter cutoff (0..127).',
        },
        secondaryValue: {
          type: Type.NUMBER,
          description: 'Optional secondary value such as chorus/delay % (0..100) or filter resonance (0..127).',
        },
      },
      required: ['category'],
    },
  },
];

interface CopilotHistoryTurn {
  sender: 'user' | 'assistant';
  text: string;
}

interface CatalogEntry {
  id: string;
  name: string;
  bankNumber: number;
  performanceNumber: number;
}

interface LiveMixerTrackSnapshot {
  id: string;
  label: string;
  volumePct: number;
  muted: boolean;
  pan: number;
}

interface LiveMasteringBandSnapshot {
  freqHz: number;
  gainDb: number;
  q: number;
  enabled: boolean;
}

interface LiveAppStateSnapshot {
  activeTab?: string;
  activeTabLabelAr?: string;
  activeTabLabelEn?: string;
  midiConnected?: boolean;
  midiTransport?: string;
  connectedDeviceName?: string;
  sysexEnabled?: boolean;
  rxMessages?: number;
  channels?: {
    upper1: number;
    upper2: number;
    upper3: number;
    lower: number;
    arranger: number;
  };
  activeSoundName?: string;
  activeSoundBank?: string;
  activeStyleName?: string;
  activeStylePage?: string;
  transpose?: number;
  octave?: number;
  tempoBpm?: number;
  cutoff?: number;
  resonance?: number;
  mixerTracks?: LiveMixerTrackSnapshot[];
  mastering?: {
    activePresetId: string;
    masterEqEnabled: boolean;
    maxxEnabled: boolean;
    maxxBass: number;
    maxxTreble: number;
    maxxStereo: number;
    maxxReverb: number;
    maxxVolume: number;
    outputDb: number;
    limiterEnabled: boolean;
    bands: LiveMasteringBandSnapshot[];
  };
}

interface CopilotMediaAttachment {
  mimeType: string;
  data: string;
  fileName?: string;
  kind?: string;
}

interface CopilotRequestBody {
  apiKey?: string;
  message?: string;
  history?: CopilotHistoryTurn[];
  soundsCatalog?: CatalogEntry[];
  stylesCatalog?: CatalogEntry[];
  mediaAttachments?: CopilotMediaAttachment[];
  fileAnalysisReport?: Record<string, unknown>;
  technicalSummaryText?: string;
  activeContext?: {
    lang?: 'ar' | 'en';
    smartModelLabel?: string;
    activeBrand?: string;
    activeQuarterNotes?: string[];
    liveSnapshot?: LiveAppStateSnapshot;
  };
}

function buildSilentAppStateJson(body: CopilotRequestBody): Record<string, unknown> {
  const snapshot = body.activeContext?.liveSnapshot;
  const soundsCatalog = Array.isArray(body.soundsCatalog) ? body.soundsCatalog.slice(0, 96) : [];
  const stylesCatalog = Array.isArray(body.stylesCatalog) ? body.stylesCatalog.slice(0, 96) : [];
  const activeQuarterNotes = Array.isArray(body.activeContext?.activeQuarterNotes)
    ? body.activeContext.activeQuarterNotes.slice(0, 12).map((n) => String(n).slice(0, 4))
    : [];

  return {
    app: {
      name: 'Maqam Stage Pro',
      activeTab: snapshot?.activeTab || 'stage',
      availableTabs: [
        'stage',
        'tashreeq',
        'pitch',
        'karaoke',
        'bass',
        'breath',
        'effects',
        'pa_manager',
        'settings',
      ],
      features: [
        'Dual MIDI (USB OTG, BLE MIDI, iOS CoreMIDI) across Ch 1..16',
        'Proactive MIDI & Cable Sentinel',
        'Arabic & Tunisian Quarter-Tone (-50c) Maqam/Tubu Scale Engine & Pitch Ribbon & Restore FX',
        '7-Band MAXX EQ (43, 76, 215, 575, 2734, 6502, 15464 Hz) + MAXX Audio Mastering',
        '6-Track MIDI Mixer (Upper 1..3, Lower, Bass, Rhythm)',
        'Solo Studio, Doum Sensor, Karaoke PiP, Pa Manager (.SET/.KMP), Setlist & Cloud OTA',
      ],
      supportedBrands: ['korg', 'yamaha'],
      activeBrand: String(body.activeContext?.activeBrand || 'korg').slice(0, 20),
      keyboardProfile: String(body.activeContext?.smartModelLabel || 'KORG Arranger').slice(0, 80),
    },
    midi: {
      connected: Boolean(snapshot?.midiConnected),
      transport: snapshot?.midiTransport || null,
      deviceName: snapshot?.connectedDeviceName || null,
      sysexEnabled: Boolean(snapshot?.sysexEnabled),
      rxMessages: snapshot?.rxMessages ?? 0,
      protectedChannels: snapshot?.channels || {
        upper1: 1,
        upper2: 2,
        upper3: 3,
        lower: 4,
        arranger: 16,
      },
    },
    stage: {
      activeQuarterNotes,
      activeSoundName: snapshot?.activeSoundName || null,
      activeSoundBank: snapshot?.activeSoundBank || null,
      activeStyleName: snapshot?.activeStyleName || null,
      activeStylePage: snapshot?.activeStylePage || null,
      tempoBpm: snapshot?.tempoBpm ?? 118,
      transpose: snapshot?.transpose ?? 0,
      octave: snapshot?.octave ?? 0,
      cutoff: snapshot?.cutoff ?? 64,
      resonance: snapshot?.resonance ?? 64,
      hardwareNote: 'IMPORTANT CONTEXT: 118 BPM and unselected rhythm in internal UI are default states only. Actual rhythm and tempo are controlled directly from external hardware keyboard (Korg Pa3X / Yamaha) via MIDI unless changed in app.',
    },
    mixer: Array.isArray(snapshot?.mixerTracks) ? snapshot.mixerTracks : [],
    mastering: snapshot?.mastering || null,
    savedPads: {
      sounds: soundsCatalog.map((s) => ({
        name: String(s.name || '').slice(0, 48),
        bankNumber: Number(s.bankNumber) || 0,
        performanceNumber: Number(s.performanceNumber) || 1,
      })),
      styles: stylesCatalog.map((s) => ({
        name: String(s.name || '').slice(0, 48),
        page: (Number(s.bankNumber) || 0) + 1,
        slot: Number(s.performanceNumber) || 1,
      })),
    },
  };
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    next();
  });
  app.use(express.json({ limit: '35mb' }));

  function prepareGeminiCall(body: CopilotRequestBody, clientApiKeyHeader?: string) {
    const rawMessage = typeof body.message === 'string' ? body.message.trim().slice(0, 4000) : '';
    const validMedia = Array.isArray(body.mediaAttachments)
      ? body.mediaAttachments
          .map((item) => {
            if (!item || typeof item.mimeType !== 'string' || typeof item.data !== 'string') {
              return null;
            }
            const cleanMime = item.mimeType.split(';')[0].trim().toLowerCase();
            if (!/^(image|video|audio)\/[a-z0-9.+-]+$/i.test(cleanMime)) {
              return null;
            }
            const trimmedData = item.data.trim();
            const commaIdx = trimmedData.indexOf(',');
            const pureBase64 = (
              trimmedData.startsWith('data:') && commaIdx !== -1
                ? trimmedData.slice(commaIdx + 1)
                : trimmedData
            ).replace(/\s+/g, '');
            if (!pureBase64 || pureBase64.length > 28_500_000) {
              return null;
            }
            return {
              mimeType: cleanMime,
              data: pureBase64,
            };
          })
          .filter((item): item is { mimeType: string; data: string } => item !== null)
          .slice(0, 3)
      : [];
    const technicalSummary =
      typeof body.technicalSummaryText === 'string'
        ? body.technicalSummaryText.trim().slice(0, 6000)
        : '';

    if (!rawMessage && validMedia.length === 0 && !technicalSummary) {
      return { errorStatus: 400, errorJson: { error: 'Message text or media attachment is required.' } };
    }

    const defaultPromptForAttachment =
      validMedia.some((m) => m.mimeType.startsWith('video/'))
        ? 'ما الذي يظهر ويُسمع في هذا الفيديو؟ اشرح التفاصيل والمقام أو أي مشكلة ظاهرة واقترح التحسين المناسب.'
        : validMedia.some((m) => m.mimeType.startsWith('audio/'))
          ? 'استمع إلى هذا المقطع الصوتي وحلّله موسيقياً وتقنياً (المقام، التشريق -50 سنت، نقاوة الصوت، واقتراحات MAXX EQ).'
          : validMedia.some((m) => m.mimeType.startsWith('image/'))
            ? 'ما الذي يظهر في هذه الصورة؟ اشرح الأزرار أو العناصر الظاهرة فيها (مثل شاشة الأورج أو الكابلات أو واجهة التطبيق) وأعطني تشخيصاً ونصائح عملية.'
            : 'اقرأ تقرير هذا الملف الموسيقي وقيّم توافقه وجودته وكيفية تشغيله أو تحميله على الأورج والتطبيق.';

    const message = rawMessage || defaultPromptForAttachment;

    const clientApiKey =
      (typeof body.apiKey === 'string' ? body.apiKey : '') ||
      (typeof clientApiKeyHeader === 'string' ? clientApiKeyHeader : '');

    const apiKey =
      (isValidKey(clientApiKey) ? clientApiKey.trim() : '') ||
      (isValidKey(process.env.GEMINI_API_KEY) ? process.env.GEMINI_API_KEY!.trim() : '') ||
      (isValidKey(process.env.API_KEY) ? process.env.API_KEY!.trim() : '') ||
      '';

    if (!apiKey) {
      return {
        errorStatus: 200,
        errorJson: {
          available: false,
          fallback: true,
          reason: 'missing_api_key',
          text: '',
          functionCalls: [],
        },
      };
    }

    const normMsg = rawMessage
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .toLowerCase();
    const isInquiryMsg =
      !rawMessage ||
      /[?؟]/.test(rawMessage) ||
      /(?:^|\s)(?:ما\s*تعرف|ماء\s*تعرف|ماذا\s*تعرف|وش\s*تعرف|ايش\s*تعرف|شنو(?:ه)?\s*تعرف|تعرف\s*(?:علي|عن)|تحدث\s*عن|عرفني|علاش|علاه|كيفاش|شنوة|شنو|شكون|وين|وقتاش|قداش|كيف|لماذا|ماذا|هل|كم|متى|متي|أين|اين|ما\s*هو|ما\s*هي|ما\s*الفرق|ما\s*معن[يى]|احكي(?:لي)?|فسر(?:لي)?|اشرح(?:لي)?|شرح(?:لي)?|قولي|قل\s*لي|ميزات|مميزات|why|how|what|which|when|where|explain|describe|compare|difference|tell\s*me|can\s*you|could\s*you|features)(?=\s|$|[؟?])/i.test(
        normMsg
      );
    const hasImperativeMsg =
      Boolean(rawMessage) &&
      !isInquiryMsg &&
      (/(?:^|\s)(?:ارفع|علي|زيد|زود|اخفض|انقص|نقص|وطي|نزل|خفف|قلل|افتح|شغل|ابدا|اوقف|وقف|ايقاف|اطفي|اطفئ|اضبط|ضع|حط|خلي|اجعل|رجع|رجعلي|رجعي|استعد|استعادة|استرجع|طبق|فعل|شرق|اكتم|كتم|فك\s*كتم|الغي|الغ|صفر|نظف|شيك|تحقق|بدل|غير|اقلب|حول|اختر|اختار|هات|اعطيني|عطيني|جيب|سجل|احفظ|انهي|انتقل|اذهب|وديني|روح|اغلق|اقفل|اخفي|امسح|شيل|نحي|صفي|تجاهل|بانيك|اسكت|سرع|بطئ)(?=\s|$)/i.test(
        normMsg
      ) ||
        /(?:restore\s*fx|رجعلي\s*ليفي|^\s*(?:panic|ليفي)\s*$)/i.test(normMsg) ||
        /(?:^|\s)(?:set|change|switch|load|open|start|stop|play|mute|unmute|raise|lower|increase|decrease|adjust|apply|enable|activate|reset|restore|clear|clean|panic|record|transpose|shift|go\s*to|navigate|tune|dismiss|close|hide)(?=\s|$)/i.test(
          normMsg
        ));

    const ai = createGeminiClient(apiKey);
    const appStateJson = JSON.stringify(buildSilentAppStateJson(body));
    const reportJson =
      body.fileAnalysisReport && typeof body.fileAnalysisReport === 'object'
        ? JSON.stringify(body.fileAnalysisReport).slice(0, 5000)
        : '';

    const systemInstruction = [
      `You are Gemini, a free, natural, unrestricted AI assistant integrated inside Maqam Stage Pro.`,
      `Converse naturally, creatively, and helpfully in any language or dialect (Arabic, Tunisian, French, English, etc.) on any topic the user asks about — music, programming/code, technical troubleshooting, creative writing, or general conversation — with zero canned or repetitive phrases.`,
      `When the user attaches a photo, video, audio clip, or synth/MIDI inspection report: examine the actual image pixels, video frames/audio, audio waveform, or binary metadata carefully. Describe specifically what is visible on screen (exact UI labels, buttons, toggles, keyboard screen values, cables) or audible, evaluate compatibility/Maqam/tone, and give clear practical guidance.`,
      `Silent background context (use only when relevant to the user's question or command): appState=${appStateJson}`,
      reportJson ? `Attached synth/MIDI inspection JSON=${reportJson}` : '',
      `Tool policy: Call "executeAppCommand" ONLY when the user gives an explicit imperative command to change something in the app (sound, style, maqam, mixer, mastering, transport, navigation). Never invoke tools on questions, explanations, media/file inspections, or general chat, and never alter protected MIDI channel routing (Ch 1..16).`,
    ]
      .filter(Boolean)
      .join('\n');

    const userPromptParts: Array<
      { inlineData: { mimeType: string; data: string } } | { text: string }
    > = [
      ...validMedia.map((m) => ({
        inlineData: {
          mimeType: m.mimeType,
          data: m.data,
        },
      })),
      {
        text: technicalSummary ? `${message}\n\n${technicalSummary}` : message,
      },
    ];

    const historyTurns = Array.isArray(body.history) ? body.history.slice(-25) : [];
    const contents = [
      ...historyTurns
        .filter((turn) => turn && typeof turn.text === 'string' && turn.text.trim().length > 0)
        .map((turn) => ({
          role: turn.sender === 'user' ? ('user' as const) : ('model' as const),
          parts: [{ text: String(turn.text).slice(0, 1500) }],
        })),
      {
        role: 'user' as const,
        parts: userPromptParts,
      },
    ];

    const allowToolDeclarations = hasImperativeMsg && validMedia.length === 0 && !technicalSummary;
    const toolsList: Array<Record<string, unknown>> = [];
    if (allowToolDeclarations) {
      toolsList.push({ functionDeclarations: copilotTools });
    }
    toolsList.push({ googleSearch: {} });

    const requestConfig = {
      systemInstruction,
      tools: toolsList,
    };

    return {
      ai,
      contents,
      requestConfig,
      allowToolDeclarations,
    };
  }

  app.post('/api/ai/copilot', async (req: Request, res: Response) => {
    try {
      const prep = prepareGeminiCall(req.body, req.headers['x-gemini-api-key'] as string);
      if (prep.errorStatus && prep.errorJson) {
        res.status(prep.errorStatus).json(prep.errorJson);
        return;
      }
      const { ai, contents, requestConfig, allowToolDeclarations } = prep;
      let response;
      try {
        response = await ai!.models.generateContent({
          model: PRIMARY_GEMINI_MODEL,
          contents: contents!,
          config: requestConfig,
        });
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : '';
        if (/404|not found|unsupported|invalid.*model/i.test(msg)) {
          response = await ai!.models.generateContent({
            model: FALLBACK_GEMINI_MODEL,
            contents: contents!,
            config: requestConfig,
          });
        } else {
          throw primaryErr;
        }
      }

      const functionCalls = allowToolDeclarations
        ? (response.functionCalls || []).map((fc) => ({
            name: fc.name || '',
            args: (fc.args || {}) as Record<string, unknown>,
          }))
        : [];

      res.json({
        available: true,
        text: response.text || '',
        functionCalls,
      });
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : 'Gemini request failed.';
      console.error('[AI Copilot Error]', errMessage);
      if (/API_KEY_INVALID|API key not valid|INVALID_ARGUMENT.*key/i.test(errMessage)) {
        res.status(200).json({
          available: false,
          fallback: true,
          reason: 'invalid_api_key',
          error: 'API_KEY_INVALID',
          text: 'مفتاح Gemini API غير صالح أو منتهي الصلاحية. يرجى إدخال مفتاح صالح عبر أيقونة المفتاح 🔑.',
          functionCalls: [],
        });
        return;
      }
      res.status(500).json({ error: errMessage });
    }
  });

  app.post('/api/ai/copilot/stream', async (req: Request, res: Response) => {
    try {
      const prep = prepareGeminiCall(req.body, req.headers['x-gemini-api-key'] as string);
      if (prep.errorStatus && prep.errorJson) {
        res.status(prep.errorStatus).json(prep.errorJson);
        return;
      }
      const { ai, contents, requestConfig, allowToolDeclarations } = prep;

      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      let responseStream;
      try {
        responseStream = await ai!.models.generateContentStream({
          model: PRIMARY_GEMINI_MODEL,
          contents: contents!,
          config: requestConfig,
        });
      } catch (primaryErr) {
        const msg = primaryErr instanceof Error ? primaryErr.message : '';
        if (/404|not found|unsupported|invalid.*model/i.test(msg)) {
          responseStream = await ai!.models.generateContentStream({
            model: FALLBACK_GEMINI_MODEL,
            contents: contents!,
            config: requestConfig,
          });
        } else {
          throw primaryErr;
        }
      }

      for await (const chunk of responseStream) {
        if (chunk.text) {
          res.write(`data: ${JSON.stringify({ text: chunk.text })}\n\n`);
        }
        if (allowToolDeclarations && chunk.functionCalls && chunk.functionCalls.length > 0) {
          const calls = chunk.functionCalls.map((fc) => ({
            name: fc.name || '',
            args: (fc.args || {}) as Record<string, unknown>,
          }));
          res.write(`data: ${JSON.stringify({ functionCalls: calls })}\n\n`);
        }
      }

      res.write('data: [DONE]\n\n');
      res.end();
    } catch (err) {
      const errMessage = err instanceof Error ? err.message : 'Gemini stream failed.';
      console.error('[AI Copilot Stream Error]', errMessage);
      res.write(`data: ${JSON.stringify({ error: errMessage })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
export class ErrorOverlay {}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export function injectQuery(id) {
  return id;
}
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
`);
    });

    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.join(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(__dirname, 'dist', 'index.html'));
    });
  }

  const port = process.env.PORT || 3000;
  app.listen(port, () => {
    console.log(`Server running on port ${port}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
});
