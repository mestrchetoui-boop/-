import { CustomPadButton } from '../types';
import { KORG_SOUND_LIBRARY } from '../data/korgPresets';
import { midiEngine } from './midiEngine';
import { bleMidiService } from './bleMidiService';

export interface IndexedStageEntry {
  pad: CustomPadButton;
  normName: string;
  looseName: string;
  tokens: string[];
  bilingualTokens: string[];
}

export interface SmartVoiceIndexSnapshot {
  sounds: IndexedStageEntry[];
  styles: IndexedStageEntry[];
  libraryCount: number;
  bankCount: number;
  pageCount: number;
  scannedAt: number;
}

export interface AutoScanReport {
  index: SmartVoiceIndexSnapshot;
  usbConnected: boolean;
  bleConnected: boolean;
  outputNames: string[];
  inputNames: string[];
  sysexEnabled: boolean;
  channelsReady: boolean;
  toastMessageAr: string;
  toastMessageEn: string;
}

export function normalizeAr(text: string): string {
  return text
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    .trim();
}

export function normalizeLooseAr(text: string): string {
  return normalizeAr(text).replace(/[^a-z0-9\u0600-\u06FF]/g, '');
}

export function stripArabicDefiniteArticle(word: string): string {
  const clean = normalizeLooseAr(word);
  if (clean.length > 3 && clean.startsWith('ال')) {
    return clean.slice(2);
  }
  return clean;
}

/**
 * Automatic Speech-to-Text Phonetic Error Correction before command parsing.
 * Fixes frequent Arabic STT/dialect transcription errors while preserving Latin/English.
 */
export function phoneticCorrectArabic(rawInput: string): string {
  if (!rawInput || !rawInput.trim()) return rawInput;
  let text = rawInput;

  const replacements: Array<[RegExp, string]> = [
    // Rhythms / Styles STT typos
    [/(^|\s)(?:ال)?(?:إقاع|اقاع|ايقاعا)(?=\s|$|[؟?!,.])/gi, '$1إيقاع'],
    [/(^|\s)(?:ال)?(?:مكسوم|مقصوم)(?=\s|$|[؟?!,.])/gi, '$1مقسوم'],
    [/(^|\s)(?:ال)?(?:مزويد|مزوود|مزود)(?=\s|$|[؟?!,.])/gi, '$1مزود'],
    [/(^|\s)(?:ال)?(?:شعبى|شعبي)(?=\s|$|[؟?!,.])/gi, '$1شعبي'],
    // Maqam STT typos
    [/(^|\s)(?:ال)?(?:بايتي|بياتى|بياتيه)(?=\s|$|[؟?!,.])/gi, '$1بياتي'],
    [/(^|\s)(?:ال)?(?:رست)(?=\s|$|[؟?!,.])/gi, '$1راست'],
    [/(^|\s)(?:ال)?(?:صبى|صبه)(?=\s|$|[؟?!,.])/gi, '$1صبا'],
    [/(^|\s)(?:ال)?(?:حجز|هجاز)(?=\s|$|[؟?!,.])/gi, '$1حجاز'],
    [/(^|\s)(?:ال)?(?:سيكا|سيكه|سيكاة|صيكا|صيكاه|سيكاه)(?=\s|$|[؟?!,.])/gi, '$1سيكاه'],
    [/(^|\s)(?:ال)?(?:نهوند|نهاواند|نهاون)(?=\s|$|[؟?!,.])/gi, '$1نهاوند'],
    // Instrument / Sound STT typos
    [/(^|\s)(?:ال)?(?:قنون)(?=\s|$|[؟?!,.])/gi, '$1قانون'],
    [/(^|\s)(?:ال)?(?:كمنجه|كمنجا|كمنجة|كمنجاة|فيولين)(?=\s|$|[؟?!,.])/gi, '$1كمان'],
    [/(^|\s)(?:ال)?(?:سترنج|سترنغ|سترينق|سترنق)(?=\s|$|[؟?!,.])/gi, '$1سترينغ'],
    [/(^|\s)(?:ال)?(?:بوزق|بوزوك|بوزوق)(?=\s|$|[؟?!,.])/gi, '$1بزق'],
    [/(^|\s)(?:ال)?(?:اكرديون|كورديون)(?=\s|$|[؟?!,.])/gi, '$1أكورديون'],
    [/(^|\s)(?:ال)?(?:زورنه|زورني)(?=\s|$|[؟?!,.])/gi, '$1زورنا'],
    [/(^|\s)(?:ال)?(?:قوالا|كاوالا)(?=\s|$|[؟?!,.])/gi, '$1كوالا'],
    // Mixer / Effects / Keyboard STT typos
    [/(^|\s)(?:ال)?(?:مايكسر|ماكسر|مكسر)(?=\s|$|[؟?!,.])/gi, '$1ميكسر'],
    [/(^|\s)(?:ال)?(?:ريفرب|رفرب|رفيرب)(?=\s|$|[؟?!,.])/gi, '$1ريفيرب'],
    [/(^|\s)(?:ال)?(?:ترنسبوس|ترانسبوس|ترانزبوز)(?=\s|$|[؟?!,.])/gi, '$1ترانسبوز'],
    [/(^|\s)(?:ال)?(?:اوكتف|اكتف|اكتاف)(?=\s|$|[؟?!,.])/gi, '$1أوكتاف'],
    [/(^|\s)(?:ال)?(?:اورغ|ارغ|أورق|اورق)(?=\s|$|[؟?!,.])/gi, '$1أورج'],
    // Bilingual Franco / Spoken common words
    [/\b(?:el\s*oud|l3oud|3oud)\b/gi, 'oud'],
    [/\b(?:enney|ennay|nai)\b/gi, 'nay'],
    [/\b(?:kanoun|qanoun)\b/gi, 'kanun'],
    [/\b(?:kamanja|kaman|violon)\b/gi, 'violin'],
    [/\b(?:mezwed|mzoued)\b/gi, 'mezoued'],
    [/\b(?:maksoom|ma9soum|maksoum)\b/gi, 'maqsoum'],
    [/\b(?:bayat|bayaty)\b/gi, 'bayati'],
  ];

  for (const [pattern, replacement] of replacements) {
    text = text.replace(pattern, replacement);
  }

  return text;
}

const BILINGUAL_TOKEN_EXPANSIONS: Array<{ match: RegExp; aliases: string[] }> = [
  { match: /(?:oud|عود)/i, aliases: ['oud', 'عود'] },
  { match: /(?:nay|ناي)/i, aliases: ['nay', 'ناي'] },
  { match: /(?:kawala|kamala|كوالا|كمالا)/i, aliases: ['kawala', 'kamala', 'كوالا'] },
  { match: /(?:kanun|qanun|قانون)/i, aliases: ['kanun', 'qanun', 'قانون'] },
  { match: /(?:string|violin|سترينغ|سترينج|كمان|وتريات)/i, aliases: ['string', 'violin', 'سترينغ', 'كمان', 'وتريات'] },
  { match: /(?:accord|اكورديون)/i, aliases: ['accord', 'accordion', 'اكورديون'] },
  { match: /(?:bouzouk|بزق)/i, aliases: ['bouzouk', 'بزق'] },
  { match: /(?:zourna|mejwez|mizmar|زورنا|مجوز|مزمار)/i, aliases: ['zourna', 'mejwez', 'mizmar', 'زورنا', 'مجوز', 'مزمار'] },
  { match: /(?:piano|بيانو)/i, aliases: ['piano', 'بيانو'] },
  { match: /(?:sax|ساكس)/i, aliases: ['sax', 'ساكس'] },
  { match: /(?:trumpet|brass|ترامبت|نحاس)/i, aliases: ['trumpet', 'brass', 'ترامبت', 'نحاس'] },
  { match: /(?:guitar|جيتار|غيتار)/i, aliases: ['guitar', 'جيتار'] },
  { match: /(?:lead|triton|ليد|ترايتون|تريتون)/i, aliases: ['lead', 'triton', 'ليد', 'ترايتون'] },
  { match: /(?:organ|اورجان)/i, aliases: ['organ', 'اورجان'] },
  { match: /(?:saidi|صعيدي)/i, aliases: ['saidi', 'صعيدي'] },
  { match: /(?:wehda|وحده|وحدة)/i, aliases: ['wehda', 'وحده'] },
  { match: /(?:rumba|رومبا)/i, aliases: ['rumba', 'رومبا'] },
  { match: /(?:baladi|بلدي)/i, aliases: ['baladi', 'بلدي'] },
  { match: /(?:laff|لف)/i, aliases: ['laff', 'لف'] },
  { match: /(?:dabke|دبكه|دبكة)/i, aliases: ['dabke', 'دبكه'] },
  { match: /(?:hajaa|هجع|هجعه)/i, aliases: ['hajaa', 'هجع'] },
  { match: /(?:staifi|سطايفي)/i, aliases: ['staifi', 'سطايفي'] },
  { match: /(?:mezoued|مزود)/i, aliases: ['mezoued', 'مزود'] },
  { match: /(?:fezzani|فزاني)/i, aliases: ['fezzani', 'فزاني'] },
  { match: /(?:allaouy|allawi|علاوي)/i, aliases: ['allaouy', 'allawi', 'علاوي'] },
  { match: /(?:reggada|ركاده|رقاده)/i, aliases: ['reggada', 'ركاده', 'رقاده'] },
  { match: /(?:maqsoum|maqsoom|مقسوم)/i, aliases: ['maqsoum', 'maqsoom', 'مقسوم'] },
  { match: /(?:chaoui|chawii|شاوي)/i, aliases: ['chaoui', 'chawii', 'شاوي'] },
  { match: /(?:maghreb|مغربي)/i, aliases: ['maghreb', 'مغربي'] },
  { match: /(?:samai|سماعي)/i, aliases: ['samai', 'سماعي'] },
  { match: /(?:gnawa|كناوه|قناوه)/i, aliases: ['gnawa', 'كناوه'] },
  { match: /(?:chaabi|شعبي)/i, aliases: ['chaabi', 'شعبي'] },
  { match: /(?:zendali|زندالي)/i, aliases: ['zendali', 'زندالي'] },
  { match: /(?:tarab|طرب)/i, aliases: ['tarab', 'طرب'] },
  { match: /(?:waltz|فالس)/i, aliases: ['waltz', 'فالس'] },
  { match: /(?:sirto|سيرتو)/i, aliases: ['sirto', 'سيرتو'] },
  { match: /(?:khaliji|خليجي)/i, aliases: ['khaliji', 'خليجي'] },
  { match: /(?:malouf|مالوف|ملوف)/i, aliases: ['malouf', 'مالوف'] },
  { match: /(?:ray|rai|راي)/i, aliases: ['ray', 'rai', 'راي'] },
];

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const prev = new Array<number>(n + 1);
  const curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= n; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      curr[j] = Math.min(prev[j] + 1, curr[j - 1] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j <= n; j++) prev[j] = curr[j];
  }
  return prev[n];
}

function tokenSimilarity(qTok: string, targetTok: string): number {
  const a = stripArabicDefiniteArticle(qTok);
  const b = stripArabicDefiniteArticle(targetTok);
  if (!a || !b) return 0;
  if (a === b) return 1.0;
  if (a.length >= 2 && b.startsWith(a)) return 0.92;
  if (b.length >= 2 && a.startsWith(b)) return 0.88;
  if (a.length >= 3 && b.includes(a)) return 0.84;
  if (b.length >= 3 && a.includes(b)) return 0.8;
  const maxLen = Math.max(a.length, b.length);
  if (maxLen < 3) return 0;
  const dist = levenshteinDistance(a, b);
  const ratio = 1 - dist / maxLen;
  return ratio >= 0.62 ? ratio * 0.9 : 0;
}

function loadRawPads(key: string): CustomPadButton[] {
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((p): p is CustomPadButton => Boolean(p && typeof p === 'object' && p.name));
      }
    }
  } catch {}
  return [];
}

function indexPadList(pads: CustomPadButton[]): IndexedStageEntry[] {
  const nonEmpty = pads.filter((p) => !p.isEmpty && p.name && !/^empty$/i.test(p.name.trim()));
  const source = nonEmpty.length > 0 ? nonEmpty : pads;

  return source.map((pad) => {
    const normName = normalizeAr(pad.name);
    const looseName = normalizeLooseAr(pad.name);
    const rawTokens = normName
      .split(/[\s\-_./]+/)
      .map((t) => stripArabicDefiniteArticle(t))
      .filter((t) => t.length >= 1);

    const bilingual = new Set<string>(rawTokens);
    for (const rule of BILINGUAL_TOKEN_EXPANSIONS) {
      if (rule.match.test(normName) || rule.match.test(pad.name)) {
        rule.aliases.forEach((al) => bilingual.add(stripArabicDefiniteArticle(al)));
      }
    }

    return {
      pad,
      normName,
      looseName,
      tokens: rawTokens,
      bilingualTokens: Array.from(bilingual),
    };
  });
}

let cachedSnapshot: SmartVoiceIndexSnapshot | null = null;
let lastAutoScanReport: AutoScanReport | null = null;

export function rebuildSmartVoiceIndex(): SmartVoiceIndexSnapshot {
  const sounds = indexPadList(loadRawPads('korg_arabscale_sounds'));
  const styles = indexPadList(loadRawPads('korg_arabscale_styles'));

  const snapshot: SmartVoiceIndexSnapshot = {
    sounds,
    styles,
    libraryCount: KORG_SOUND_LIBRARY.length,
    bankCount: 8,
    pageCount: 9,
    scannedAt: Date.now(),
  };

  cachedSnapshot = snapshot;
  return snapshot;
}

export function getSmartVoiceIndex(): SmartVoiceIndexSnapshot {
  if (!cachedSnapshot) {
    return rebuildSmartVoiceIndex();
  }
  return cachedSnapshot;
}

export function getLastAutoScanReport(): AutoScanReport | null {
  return lastAutoScanReport;
}

/**
 * Automatic Background Scan, Library Pre-Indexing & Safe MIDI Health Check.
 * Respects existing MIDI Ch 1..16 configuration and sends NO disruptive SysEx on connect.
 */
export function runAutoScanAndPreIndexOnConnect(): AutoScanReport {
  const index = rebuildSmartVoiceIndex();
  const usbConnected = midiEngine.hasConnectedOutput();
  const bleConnected = bleMidiService.isConnected();
  const outputNames = midiEngine.getOutputs().map((o) => o.name);
  const inputNames = midiEngine.getInputs().map((i) => i.name);
  const sysexEnabled = midiEngine.isSysExEnabled();
  const channels = midiEngine.getChannels();
  const channelsReady =
    channels.upper1 >= 1 &&
    channels.upper1 <= 16 &&
    channels.arranger >= 1 &&
    channels.arranger <= 16;

  const report: AutoScanReport = {
    index,
    usbConnected,
    bleConnected,
    outputNames,
    inputNames,
    sysexEnabled,
    channelsReady,
    toastMessageAr: '✓ تم توصيل الأورج وفحص جميع الأصوات والإيقاعات — المساعد الذكي جاهز',
    toastMessageEn: `✓ Keyboard connected & ${index.sounds.length} sounds + ${index.styles.length} styles indexed — AI ready`,
  };

  lastAutoScanReport = report;
  return report;
}

/**
 * Single highest-scoring fuzzy match across indexed Sound or Style pads.
 * Supports Levenshtein typos, Arabic definite article ("ال") stripping, and bilingual Franco/AR/EN mapping.
 */
export function fuzzyFindBestPad(
  rawQueryTokens: string[],
  kind: 'sound' | 'style',
  minThreshold = 0.62
): { pad: CustomPadButton; score: number } | null {
  if (!rawQueryTokens || rawQueryTokens.length === 0) return null;

  const index = getSmartVoiceIndex();
  const entries = kind === 'sound' ? index.sounds : index.styles;
  if (entries.length === 0) return null;

  const cleanQueryTokens = rawQueryTokens
    .map((t) => stripArabicDefiniteArticle(t))
    .filter((t) => t.length >= 2);
  if (cleanQueryTokens.length === 0) return null;

  const fullQueryLoose = cleanQueryTokens.join('');

  let bestEntry: IndexedStageEntry | null = null;
  let bestScore = 0;

  for (const entry of entries) {
    let score = 0;

    if (entry.looseName && fullQueryLoose === entry.looseName) {
      score += 2.5;
    }

    let matchedTokenSum = 0;
    for (const qTok of cleanQueryTokens) {
      let bestTokSim = 0;
      for (const candTok of entry.bilingualTokens) {
        const sim = tokenSimilarity(qTok, candTok);
        if (sim > bestTokSim) bestTokSim = sim;
      }
      matchedTokenSum += bestTokSim;
    }

    const avgTokScore = matchedTokenSum / cleanQueryTokens.length;
    score += avgTokScore;

    // Slight boost for primary slot index on exact ties so "STRING 1" wins over "STRING 4" when no number given
    if (score >= minThreshold) {
      const hasNumberQuery = cleanQueryTokens.some((t) => /^\d+$/.test(t));
      if (!hasNumberQuery) {
        score += Math.max(0, 0.02 - (entry.pad.slotIndex ?? 0) * 0.001);
      }
      if (score > bestScore) {
        bestScore = score;
        bestEntry = entry;
      }
    }
  }

  if (!bestEntry || bestScore < minThreshold) return null;
  return { pad: bestEntry.pad, score: bestScore };
}

/**
 * Switch directly to Next or Previous non-empty Sound pad (never repeats current active sound).
 */
export function getNextOrPrevSoundPad(direction: 'next' | 'prev'): CustomPadButton | null {
  const allPads = loadRawPads('korg_arabscale_sounds');
  const usable = allPads.filter((p) => !p.isEmpty && p.name && !/^empty$/i.test(p.name.trim()));
  const list = usable.length > 0 ? usable : allPads;
  if (list.length === 0) return null;

  let currentId = '';
  try {
    currentId = localStorage.getItem('korg_stage_active_sound_id') || '';
  } catch {}

  const currentIdx = list.findIndex((p) => p.id === currentId);
  if (list.length === 1) return list[0];

  if (currentIdx === -1) {
    return direction === 'prev' ? list[list.length - 1] : list[0];
  }

  const offset = direction === 'prev' ? -1 : 1;
  const nextIdx = (currentIdx + offset + list.length) % list.length;
  const target = list[nextIdx];

  if (target.id === currentId) {
    const fallbackIdx = (nextIdx + offset + list.length) % list.length;
    return list[fallbackIdx];
  }
  return target;
}
