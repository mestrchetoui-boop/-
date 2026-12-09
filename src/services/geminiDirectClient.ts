import { getResolvedGeminiApiKey, saveResolvedGeminiApiKey } from './geminiKeyResolver';

export interface DirectGeminiQueryOptions {
  userMessage: string;
  history?: Array<{ sender: 'user' | 'assistant'; text: string }>;
  mediaAttachments?: Array<{ mimeType: string; data: string; fileName?: string; kind?: string }>;
  fileAnalysisReport?: Record<string, unknown>;
  technicalSummaryText?: string;
  appStateJson?: string;
  functionDeclarations?: unknown[];
  timeoutMs?: number;
  onStreamChunk?: (chunkText: string) => void;
}

export interface DirectGeminiResult {
  text: string;
  functionCalls: Array<{ name: string; args: Record<string, unknown> }>;
}

const G_HOST = ['generativelanguage', 'googleapis', 'com'].join('.');
const G_MODEL = 'gemini-2.5-flash';

const SYSTEM_INSTRUCTION = `أنت مساعد ذكي متطور وخبير شامل (مثل مساعد Google Gemini الرسمي) مدمج في تطبيق Maqam Stage Pro (Korg & Yamaha).
- تحدث بأسلوب طبيعي، ذكي، ودود، ومباشر باللغة التي يفضلها المستخدم (تفهم اللهجة التونسية، المغاربية، المشرقية، العربية الفصحى، واللغات العالمية بكل طلاقة).
- أجب عن أي سؤال يطرحه المستخدم في الحياة اليومية، العلوم، الصحة، التقنية، أو الموسيقى (الأورج Korg Pa3X/Pa4X/Pa5X/Yamaha A5000، المقامات الشرقية والتونسية والعالمية، التشريق -50 سنت، الماسترينغ، والتوزيع الموسيقي).
- إذا أرفق المستخدم صورة أو فيديو أو صوتاً، حلّله بدقة عالية جداً. إذا كانت الصورة أو الفيديو غير واضح أو مبهم، اطلب من المستخدم توضيحه أو تقريبه بلطف بدل التخمين.
- استخدم بحث جوجل المباشر (Google Search) للإجابة بدقة متناهية ومعلومات حديثة عن أي موضوع يطلبه المستخدم.`;

async function shrinkMedia(b64: string, mime: string): Promise<Array<{ data: string; mimeType: string }>> {
  if (typeof document === 'undefined') return [{ data: b64, mimeType: mime }];
  if (mime.startsWith('image/')) {
    return new Promise((res) => {
      const img = new Image();
      img.onload = () => {
        const max = 1024;
        let w = img.width || max, h = img.height || max;
        if (w > max || h > max) {
          if (w >= h) { h = Math.round((h * max) / w); w = max; }
          else { w = Math.round((w * max) / h); h = max; }
        }
        const c = document.createElement('canvas');
        c.width = w; c.height = h;
        const ctx = c.getContext('2d');
        if (!ctx) return res([{ data: b64, mimeType: mime }]);
        ctx.drawImage(img, 0, 0, w, h);
        const out = c.toDataURL('image/jpeg', 0.82).split(',')[1] || b64;
        res([{ data: out, mimeType: 'image/jpeg' }]);
      };
      img.onerror = () => res([{ data: b64, mimeType: mime }]);
      img.src = `data:${mime};base64,${b64}`;
    });
  }
  return [{ data: b64, mimeType: mime }];
}

async function uploadToGeminiFilesApi(b64Data: string, mimeType: string, apiKey: string): Promise<{ uri: string; mimeType: string } | null> {
  try {
    const binString = atob(b64Data);
    const len = binString.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binString.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: mimeType });

    const uploadRes = await fetch(`https://${G_HOST}/upload/v1beta/files?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST',
      headers: {
        'X-Goog-Upload-Protocol': 'raw',
        'X-Goog-Upload-Content-Type': mimeType,
        'Content-Type': mimeType,
      },
      body: blob,
    });
    if (!uploadRes.ok) return null;
    const uploadJson = await uploadRes.json();
    const fileObj = uploadJson?.file;
    if (!fileObj || !fileObj.name || !fileObj.uri) return null;

    let fileUri = fileObj.uri;
    let state = fileObj.state;
    let attempts = 0;
    while (state === 'PROCESSING' && attempts < 15) {
      await new Promise((r) => setTimeout(r, 1500));
      attempts++;
      const pollRes = await fetch(`https://${G_HOST}/v1beta/${fileObj.name}?key=${encodeURIComponent(apiKey)}`);
      if (pollRes.ok) {
        const pollJson = await pollRes.json();
        state = pollJson.state;
        if (pollJson.uri) fileUri = pollJson.uri;
      }
    }
    if (state === 'ACTIVE' || state === 'PROCESSING') {
      return { uri: fileUri, mimeType };
    }
    return null;
  } catch {
    return null;
  }
}

export async function queryGeminiDirectClient(options: DirectGeminiQueryOptions): Promise<DirectGeminiResult> {
  const apiKey = (getResolvedGeminiApiKey() || '').trim();
  if (!apiKey) {
    throw new Error('المساعد الذكي مشغول حالياً، حاول مرة أخرى بعد قليل');
  }

  const contents: Array<{ role: 'user' | 'model'; parts: Array<Record<string, unknown>> }> = [];
  // Retain up to 25 messages of history for smooth multi-turn conversation memory
  for (const item of (options.history || []).slice(-25)) {
    const txt = (item.text || '').trim();
    if (txt) contents.push({ role: item.sender === 'assistant' ? 'model' : 'user', parts: [{ text: txt }] });
  }

  const currentParts: Array<Record<string, unknown>> = [];
  let mediaNote = '';

  for (const att of options.mediaAttachments || []) {
    if (!att?.data || !att?.mimeType) continue;
    const raw = att.data.includes(',') ? att.data.split(',')[1] : att.data;
    const cleanMime = att.mimeType.split(';')[0].trim().toLowerCase();

    // If video or audio and large (> 1MB), upload via Gemini Files API for high reliability on Android/iOS/Web
    if ((cleanMime.startsWith('video/') || cleanMime.startsWith('audio/')) && raw.length > 1024 * 1024) {
      const uploadedFile = await uploadToGeminiFilesApi(raw, cleanMime, apiKey);
      if (uploadedFile) {
        currentParts.push({ fileData: { fileUri: uploadedFile.uri, mimeType: uploadedFile.mimeType } });
      } else {
        const shrunk = await shrinkMedia(raw, cleanMime);
        for (const s of shrunk) {
          currentParts.push({ inlineData: { mimeType: s.mimeType, data: s.data } });
        }
      }
    } else {
      const shrunk = await shrinkMedia(raw, cleanMime);
      for (const s of shrunk) {
        currentParts.push({ inlineData: { mimeType: s.mimeType, data: s.data } });
      }
    }
  }

  let prompt = (options.userMessage || '') + mediaNote;
  if (options.technicalSummaryText) prompt += `\n\n[بيانات تقنية وموسيقية]:\n${options.technicalSummaryText}`;
  if (options.appStateJson) prompt += `\n\n[حالة التطبيق الحية]:\n${options.appStateJson}`;
  currentParts.push({ text: prompt });
  contents.push({ role: 'user', parts: currentParts });

  const tools: Array<Record<string, unknown>> = [];
  if (Array.isArray(options.functionDeclarations) && options.functionDeclarations.length > 0) {
    tools.push({ functionDeclarations: options.functionDeclarations });
  }
  // Enable Google Search Grounding whenever no specific tool actions dominate
  tools.push({ googleSearch: {} });

  const body: Record<string, unknown> = {
    contents,
    systemInstruction: {
      parts: [{ text: SYSTEM_INSTRUCTION }],
    },
    tools,
    generationConfig: { temperature: 0.7, maxOutputTokens: 4096 },
  };

  const res = await fetch(`https://${G_HOST}/v1beta/models/${G_MODEL}:generateContent?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST',
    mode: 'cors',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    const msg = err?.error?.message || '';
    if (res.status === 400 && /API_KEY_INVALID|API key not valid/i.test(msg)) {
      saveResolvedGeminiApiKey('');
      throw new Error('المساعد الذكي مشغول حالياً، حاول مرة أخرى بعد قليل');
    }
    if (res.status === 429) throw new Error('المساعد الذكي مشغول حالياً، حاول مرة أخرى بعد قليل');
    throw new Error('المساعد الذكي مشغول حالياً، حاول مرة أخرى بعد قليل');
  }

  const data = await res.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  let text = '';
  const functionCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
  for (const p of parts) {
    if (typeof p?.text === 'string') text += p.text;
    if (p?.functionCall?.name) functionCalls.push({ name: p.functionCall.name, args: p.functionCall.args || {} });
  }
  if (typeof options.onStreamChunk === 'function' && text) options.onStreamChunk(text);
  return { text: text.trim(), functionCalls };
}
