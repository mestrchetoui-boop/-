export type AttachmentKind = 'image' | 'video' | 'audio' | 'synth' | 'other';

export interface MediaInlineData {
  mimeType: string;
  data: string;
}

export interface SynthAnalysisReport {
  fileName: string;
  extension: string;
  sizeBytes: number;
  sizeLabel: string;
  category: 'midi' | 'korg_pcg' | 'korg_kmp' | 'korg_set_zip' | 'yamaha_style' | 'sysex' | 'audio_wav' | 'audio' | 'text' | 'binary';
  brandGuess: 'Korg' | 'Yamaha' | 'General MIDI' | 'Multi-Brand' | 'Audio' | 'Unknown';
  headerSignature: string;
  details: Record<string, unknown>;
  extractedNames?: string[];
  summaryLinesAr: string[];
  summaryLinesEn: string[];
}

export interface AnalyzedAttachment {
  id: string;
  kind: AttachmentKind;
  fileName: string;
  extension: string;
  mimeType: string;
  sizeBytes: number;
  sizeLabel: string;
  previewUrl?: string;
  inlineData?: MediaInlineData;
  fileAnalysisReport?: SynthAnalysisReport;
  technicalSummaryText?: string;
  badgeText: string;
}

const MAX_INLINE_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB raw ceiling for video/audio inlineData
const MAX_SYNTH_DIRECT_READ_BYTES = 2 * 1024 * 1024; // Read up to 2 MB directly for binary inspection

const AUDIO_EXT_MIME_MAP: Record<string, string> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  flac: 'audio/flac',
  opus: 'audio/opus',
  webm: 'audio/webm',
  aiff: 'audio/aiff',
  aif: 'audio/aiff',
};

const IMAGE_EXT_MIME_MAP: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  bmp: 'image/bmp',
};

const VIDEO_EXT_MIME_MAP: Record<string, string> = {
  mp4: 'video/mp4',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  webm: 'video/webm',
  '3gp': 'video/3gpp',
  mkv: 'video/x-matroska',
  avi: 'video/x-msvideo',
};

const SYNTH_EXTENSIONS = new Set([
  'mid',
  'midi',
  'kar',
  'pcg',
  'combi',
  'prg',
  'sty',
  'prs',
  'bcs',
  'sst',
  'syx',
  'set',
  'kmp',
  'ksc',
  'ksf',
  'pcm',
  'pat',
  'sng',
  'zip',
  'uvn',
  'ppf',
  'cpi',
  'pad',
  'jxb',
]);

export function formatSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function getFileExtension(fileName: string): string {
  const idx = fileName.lastIndexOf('.');
  if (idx === -1 || idx === fileName.length - 1) return '';
  return fileName.slice(idx + 1).toLowerCase();
}

function normalizeCleanMimeType(mime: string, fallback: string): string {
  const base = (mime || '').split(';')[0].trim().toLowerCase();
  return base || fallback;
}

export function inferAttachmentKindAndMime(
  file: File,
  forcedKind?: 'image' | 'video' | 'auto'
): { kind: AttachmentKind; mimeType: string; ext: string } {
  const ext = getFileExtension(file.name);
  const rawType = normalizeCleanMimeType(file.type || '', '');

  if (forcedKind === 'image' || rawType.startsWith('image/') || ext in IMAGE_EXT_MIME_MAP) {
    return {
      kind: 'image',
      mimeType: rawType.startsWith('image/') ? rawType : IMAGE_EXT_MIME_MAP[ext] || 'image/jpeg',
      ext,
    };
  }

  if (forcedKind === 'video' || rawType.startsWith('video/') || ext in VIDEO_EXT_MIME_MAP) {
    return {
      kind: 'video',
      mimeType: rawType.startsWith('video/') ? rawType : VIDEO_EXT_MIME_MAP[ext] || 'video/mp4',
      ext,
    };
  }

  if (rawType.startsWith('audio/') || ext in AUDIO_EXT_MIME_MAP) {
    return {
      kind: 'audio',
      mimeType: rawType.startsWith('audio/') ? rawType : AUDIO_EXT_MIME_MAP[ext] || 'audio/wav',
      ext,
    };
  }

  if (SYNTH_EXTENSIONS.has(ext)) {
    return {
      kind: 'synth',
      mimeType: rawType || 'application/octet-stream',
      ext,
    };
  }

  return {
    kind: 'other',
    mimeType: rawType || 'application/octet-stream',
    ext,
  };
}

function uint8ToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function stripDataUrlPrefix(raw: string): string {
  const trimmed = (raw || '').trim();
  const commaIdx = trimmed.indexOf(',');
  if (trimmed.startsWith('data:') && commaIdx !== -1) {
    return trimmed.slice(commaIdx + 1).replace(/\s+/g, '');
  }
  return trimmed.replace(/\s+/g, '');
}

async function readBlobAsBase64(blob: Blob): Promise<string> {
  if (typeof FileReader !== 'undefined') {
    return new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        const result = typeof reader.result === 'string' ? reader.result : '';
        resolve(stripDataUrlPrefix(result));
      };
      reader.onerror = () => reject(reader.error || new Error('Failed to read file as base64.'));
      reader.readAsDataURL(blob);
    });
  }
  const buf = new Uint8Array(await blob.arrayBuffer());
  return uint8ToBase64(buf);
}

const GEMINI_NATIVE_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
]);

async function compressImageIfNeeded(file: File, originalMime: string): Promise<MediaInlineData> {
  const cleanMime = normalizeCleanMimeType(originalMime, 'image/jpeg');
  const needsFormatConvert = !GEMINI_NATIVE_IMAGE_MIMES.has(cleanMime);
  const shouldResize =
    (file.size > 1.6 * 1024 * 1024 || needsFormatConvert) &&
    typeof document !== 'undefined' &&
    typeof createImageBitmap === 'function' &&
    cleanMime !== 'image/gif';

  if (!shouldResize) {
    const data = await readBlobAsBase64(file);
    return { mimeType: cleanMime, data };
  }

  try {
    const bitmap = await createImageBitmap(file);
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const targetW = Math.max(1, Math.round(bitmap.width * scale));
    const targetH = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      return { mimeType: cleanMime, data: await readBlobAsBase64(file) };
    }
    ctx.drawImage(bitmap, 0, 0, targetW, targetH);
    bitmap.close?.();
    const outMime = 'image/jpeg';
    const dataUrl = canvas.toDataURL(outMime, 0.88);
    return { mimeType: outMime, data: stripDataUrlPrefix(dataUrl) };
  } catch {
    // Fallback to raw read
  }

  return { mimeType: cleanMime, data: await readBlobAsBase64(file) };
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  const end = Math.min(bytes.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const c = bytes[i];
    out += c >= 32 && c <= 126 ? String.fromCharCode(c) : '.';
  }
  return out;
}

function readUInt32BE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUInt16BE(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return (bytes[offset] << 8) | bytes[offset + 1];
}

function readUInt32LE(bytes: Uint8Array, offset: number): number {
  if (offset + 4 > bytes.length) return 0;
  return (
    (bytes[offset] |
      (bytes[offset + 1] << 8) |
      (bytes[offset + 2] << 16) |
      (bytes[offset + 3] << 24)) >>>
    0
  );
}

function readUInt16LE(bytes: Uint8Array, offset: number): number {
  if (offset + 2 > bytes.length) return 0;
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function extractReadableStrings(bytes: Uint8Array, minLen = 4, maxCount = 36): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  let current = '';
  const limit = Math.min(bytes.length, 512 * 1024);
  for (let i = 0; i < limit; i++) {
    const b = bytes[i];
    if ((b >= 32 && b <= 126) || b === 9) {
      current += String.fromCharCode(b);
    } else {
      const cleaned = current.trim().replace(/\s+/g, ' ');
      if (
        cleaned.length >= minLen &&
        cleaned.length <= 40 &&
        /[A-Za-z]{2,}/.test(cleaned) &&
        !/^(KORG|PCG1|PRG1|CMB1|DKT1|GLB1|SLS1|MThd|MTrk|CASM|OTSc|SFF1|SFF2)$/i.test(cleaned)
      ) {
        if (!seen.has(cleaned)) {
          seen.add(cleaned);
          results.push(cleaned);
          if (results.length >= maxCount) break;
        }
      }
      current = '';
    }
  }
  return results;
}

export function inspectMidiBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  const sig = readAscii(bytes, 0, 4);
  const isYamahaStyle = ext === 'sty' || ext === 'prs' || ext === 'sst' || ext === 'bcs';

  if (sig !== 'MThd') {
    const strings = extractReadableStrings(bytes, 4, 24);
    const hasCasm = bytes.length > 16 && strings.some((s) => /CASM|SFF|OTSc|Main\s*[A-D]/i.test(s));
    return {
      fileName,
      extension: ext,
      sizeBytes,
      sizeLabel: formatSizeLabel(sizeBytes),
      category: isYamahaStyle ? 'yamaha_style' : 'midi',
      brandGuess: isYamahaStyle || hasCasm ? 'Yamaha' : 'General MIDI',
      headerSignature: sig,
      details: { validMThd: false, readableTags: strings.slice(0, 12) },
      extractedNames: strings.slice(0, 16),
      summaryLinesAr: [
        `ملف ${fileName} (${formatSizeLabel(sizeBytes)}) لا يبدأ بترويسة MThd القياسية (الترويسة: "${sig}").`,
        strings.length > 0 ? `وسوم نصية مقروءة: ${strings.slice(0, 6).join('، ')}` : 'قد يكون الملف مضغوطاً أو تالفاً أو بتنسيق خاص.',
      ],
      summaryLinesEn: [
        `File ${fileName} (${formatSizeLabel(sizeBytes)}) does not start with standard MThd header (found "${sig}").`,
        strings.length > 0 ? `Readable tags: ${strings.slice(0, 6).join(', ')}` : 'File may be compressed, encrypted, or corrupted.',
      ],
    };
  }

  const headerLen = readUInt32BE(bytes, 4);
  const format = readUInt16BE(bytes, 8);
  const trackCount = readUInt16BE(bytes, 10);
  const division = readUInt16BE(bytes, 12);

  let pos = 8 + headerLen;
  const activeChannels = new Set<number>();
  const trackNames: string[] = [];
  const programChanges: Array<{ ch: number; pc: number }> = [];
  let noteOnCount = 0;
  let ccCount = 0;
  let sysexCount = 0;
  let pitchBendCount = 0;
  let detectedBpm: number | null = null;
  let timeSignature: string | null = null;
  const yamahaChunks: string[] = [];
  const sectionMarkers: string[] = [];

  let parsedTracks = 0;
  while (pos + 8 <= bytes.length && parsedTracks < 64) {
    const chunkId = readAscii(bytes, pos, 4);
    const chunkLen = readUInt32BE(bytes, pos + 4);
    const dataStart = pos + 8;
    const dataEnd = Math.min(bytes.length, dataStart + chunkLen);

    if (chunkId === 'MTrk') {
      parsedTracks++;
      let i = dataStart;
      let runningStatus = 0;

      while (i < dataEnd) {
        // Read VLQ delta-time
        let guard = 0;
        while (i < dataEnd && (bytes[i] & 0x80) !== 0 && guard < 4) {
          i++;
          guard++;
        }
        i++;
        if (i >= dataEnd) break;

        let status = bytes[i];
        if (status < 0x80) {
          status = runningStatus;
        } else {
          i++;
          if (status < 0xf0) runningStatus = status;
        }
        if (i > dataEnd) break;

        if (status === 0xff) {
          if (i + 1 >= dataEnd) break;
          const metaType = bytes[i++];
          let metaLen = 0;
          let shiftGuard = 0;
          while (i < dataEnd && shiftGuard < 4) {
            const b = bytes[i++];
            metaLen = (metaLen << 7) | (b & 0x7f);
            shiftGuard++;
            if ((b & 0x80) === 0) break;
          }
          const metaEnd = Math.min(dataEnd, i + metaLen);
          if (metaType === 0x03 || metaType === 0x06) {
            const label = readAscii(bytes, i, Math.min(48, metaEnd - i)).replace(/\.+$/g, '').trim();
            if (label) {
              if (metaType === 0x06 && sectionMarkers.length < 16) sectionMarkers.push(label);
              else if (trackNames.length < 16) trackNames.push(label);
            }
          } else if (metaType === 0x51 && metaEnd - i >= 3 && detectedBpm === null) {
            const usPerBeat = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
            if (usPerBeat > 0) {
              detectedBpm = Math.round(60_000_000 / usPerBeat);
            }
          } else if (metaType === 0x58 && metaEnd - i >= 2 && timeSignature === null) {
            const num = bytes[i];
            const den = Math.pow(2, bytes[i + 1]);
            timeSignature = `${num}/${den}`;
          }
          i = metaEnd;
        } else if (status === 0xf0 || status === 0xf7) {
          sysexCount++;
          let sysexLen = 0;
          let g = 0;
          while (i < dataEnd && g < 4) {
            const b = bytes[i++];
            sysexLen = (sysexLen << 7) | (b & 0x7f);
            g++;
            if ((b & 0x80) === 0) break;
          }
          i = Math.min(dataEnd, i + sysexLen);
        } else {
          const msgType = status & 0xf0;
          const ch = (status & 0x0f) + 1;
          activeChannels.add(ch);
          if (msgType === 0xc0) {
            if (i < dataEnd && programChanges.length < 24) {
              programChanges.push({ ch, pc: bytes[i] });
            }
            i += 1;
          } else if (msgType === 0xd0) {
            i += 1;
          } else {
            if (msgType === 0x90 && i + 1 < dataEnd && bytes[i + 1] > 0) noteOnCount++;
            if (msgType === 0xb0) ccCount++;
            if (msgType === 0xe0) pitchBendCount++;
            i += 2;
          }
        }
      }
    } else {
      if (chunkId.trim()) yamahaChunks.push(chunkId);
      if (chunkId === 'CASM' || chunkId === 'OTSc' || chunkId === 'MHhd') {
        const extraNames = extractReadableStrings(bytes.subarray(dataStart, dataEnd), 3, 12);
        for (const n of extraNames) {
          if (sectionMarkers.length < 16 && !sectionMarkers.includes(n)) sectionMarkers.push(n);
        }
      }
    }

    if (chunkLen <= 0 || dataEnd <= pos) break;
    pos = dataEnd;
  }

  const sortedChannels = Array.from(activeChannels).sort((a, b) => a - b);
  const detectedYamaha =
    isYamahaStyle ||
    yamahaChunks.some((c) => c === 'CASM' || c === 'OTSc' || c === 'MHhd') ||
    sectionMarkers.some((m) => /^(SFF1|SFF2|Main\s*[A-D])/i.test(m));

  const chListLabel = sortedChannels.length > 0 ? sortedChannels.map((c) => `Ch ${c}`).join(', ') : 'None';

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: detectedYamaha ? 'yamaha_style' : 'midi',
    brandGuess: detectedYamaha ? 'Yamaha' : 'General MIDI',
    headerSignature: sig,
    details: {
      smfFormat: format,
      declaredTracks: trackCount,
      parsedTracks,
      ppqn: division,
      tempoBpm: detectedBpm,
      timeSignature,
      activeChannels: sortedChannels,
      noteOnCount,
      ccCount,
      pitchBendCount,
      sysexCount,
      programChanges: programChanges.slice(0, 12),
      yamahaChunks,
      sectionMarkers,
      trackNames,
    },
    extractedNames: [...sectionMarkers, ...trackNames].slice(0, 20),
    summaryLinesAr: [
      `النوع: ${detectedYamaha ? 'إيقاع ياماها (Yamaha Style)' : `ملف MIDI قياسي (SMF Format ${format})`}`,
      `المسارات: ${trackCount} مسار | السرعة: ${detectedBpm ? `${detectedBpm} BPM` : 'غير محددة'} | الميزان: ${timeSignature || 'غير محدد'} | PPQN: ${division}`,
      `القنوات النشطة: ${chListLabel}`,
      `الأحداث المقروءة: ${noteOnCount} نوتة، ${ccCount} تحكم CC، ${pitchBendCount} Pitch Bend، ${sysexCount} SysEx${yamahaChunks.length ? ` | مقاطع ياماها: ${yamahaChunks.join(', ')}` : ''}`,
    ],
    summaryLinesEn: [
      `Type: ${detectedYamaha ? 'Yamaha Arranger Style' : `Standard MIDI File (Format ${format})`}`,
      `Tracks: ${trackCount} | Tempo: ${detectedBpm ? `${detectedBpm} BPM` : 'N/A'} | Time Sig: ${timeSignature || 'N/A'} | PPQN: ${division}`,
      `Active Channels: ${chListLabel}`,
      `Events: ${noteOnCount} Notes, ${ccCount} CC, ${pitchBendCount} Pitch Bend, ${sysexCount} SysEx`,
    ],
  };
}

export function inspectSysexBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  let msgCount = 0;
  const manufacturers = new Set<string>();
  let firstHeaderHex = '';

  const mfgName = (id: number): string => {
    if (id === 0x42) return 'Korg (0x42)';
    if (id === 0x43) return 'Yamaha (0x43)';
    if (id === 0x41) return 'Roland (0x41)';
    if (id === 0x7e) return 'Universal Non-RealTime (0x7E)';
    if (id === 0x7f) return 'Universal RealTime (0x7F)';
    return `0x${id.toString(16).toUpperCase().padStart(2, '0')}`;
  };

  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] === 0xf0) {
      msgCount++;
      if (i + 1 < bytes.length) manufacturers.add(mfgName(bytes[i + 1]));
      if (!firstHeaderHex) {
        const preview = Array.from(bytes.subarray(i, Math.min(i + 10, bytes.length)))
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' ');
        firstHeaderHex = preview;
      }
    }
  }

  const mfgList = Array.from(manufacturers);
  let brandGuess: SynthAnalysisReport['brandGuess'] = 'Unknown';
  if (mfgList.some((m) => m.includes('Korg'))) brandGuess = 'Korg';
  else if (mfgList.some((m) => m.includes('Yamaha'))) brandGuess = 'Yamaha';

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: 'sysex',
    brandGuess,
    headerSignature: firstHeaderHex || 'SYX',
    details: {
      sysexMessages: msgCount,
      manufacturers: mfgList,
      firstMessagePreviewHex: firstHeaderHex,
    },
    summaryLinesAr: [
      `النوع: ملف بيانات نظام MIDI SysEx (${msgCount} رسالة SysEx)`,
      `الشركة المصنعة المكتشفة: ${mfgList.length ? mfgList.join('، ') : 'غير محددة'}`,
      firstHeaderHex ? `بداية الترويسة السداسية: ${firstHeaderHex}` : '',
    ].filter(Boolean),
    summaryLinesEn: [
      `Type: MIDI SysEx Dump (${msgCount} SysEx frame(s))`,
      `Detected Manufacturer(s): ${mfgList.length ? mfgList.join(', ') : 'Unknown'}`,
      firstHeaderHex ? `First Header Hex: ${firstHeaderHex}` : '',
    ].filter(Boolean),
  };
}

export function inspectKorgBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  const sig = readAscii(bytes, 0, 8).replace(/\.+$/, '');
  const korgChunks: string[] = [];
  const markerCandidates = ['KORG', 'PCG1', 'PRG1', 'PBK1', 'CMB1', 'CBK1', 'DKT1', 'GLB1', 'SLS1', 'KMP1', 'MSP1', 'KSC1'];

  const scanLen = Math.min(bytes.length, 512 * 1024);
  for (let i = 0; i + 4 <= scanLen; i += 4) {
    const tag = readAscii(bytes, i, 4);
    if (markerCandidates.includes(tag) && !korgChunks.includes(tag)) {
      korgChunks.push(tag);
    }
  }

  const extractedNames = extractReadableStrings(bytes, 4, 30);
  const isSample = ext === 'kmp' || ext === 'ksc' || ext === 'ksf' || ext === 'pcm';

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: isSample ? 'korg_kmp' : 'korg_pcg',
    brandGuess: 'Korg',
    headerSignature: sig,
    details: {
      detectedChunks: korgChunks,
      extractedProgramNamesCount: extractedNames.length,
    },
    extractedNames,
    summaryLinesAr: [
      `النوع: ملف ${isSample ? 'عينات وسامبلر كورج (Korg Multisample/KSC)' : 'أصوات وكومبي كورج (Korg PCG/Program)'}`,
      `الترويسة: "${sig}" | البلوكات المكتشفة: ${korgChunks.length ? korgChunks.join(', ') : 'قياسية/مشفرة'}`,
      extractedNames.length > 0
        ? `عينات من الأسماء الداخلية: ${extractedNames.slice(0, 10).join('، ')}`
        : 'لم يُعثر على أسماء نصية واضحة في البداية.',
    ],
    summaryLinesEn: [
      `Type: Korg ${isSample ? 'Multisample/KSC' : 'PCG/Program/Combi'} File`,
      `Header: "${sig}" | Detected Chunks: ${korgChunks.length ? korgChunks.join(', ') : 'Proprietary/Binary'}`,
      extractedNames.length > 0
        ? `Sample internal names: ${extractedNames.slice(0, 10).join(', ')}`
        : 'No clear ASCII patch names found in header slice.',
    ],
  };
}

export function inspectZipArchiveBinary(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport {
  const ext = getFileExtension(fileName);
  const entries: string[] = [];
  const extHistogram: Record<string, number> = {};

  // Search for ZIP Central Directory headers (PK\x01\x02 = 0x50 0x4b 0x01 0x02)
  for (let i = 0; i + 46 <= bytes.length && entries.length < 180; i++) {
    if (
      bytes[i] === 0x50 &&
      bytes[i + 1] === 0x4b &&
      bytes[i + 2] === 0x01 &&
      bytes[i + 3] === 0x02
    ) {
      const nameLen = readUInt16LE(bytes, i + 28);
      if (nameLen > 0 && nameLen < 260 && i + 46 + nameLen <= bytes.length) {
        const entryName = readAscii(bytes, i + 46, nameLen);
        if (entryName && !entryName.endsWith('/')) {
          entries.push(entryName);
          const entryExt = getFileExtension(entryName) || 'other';
          extHistogram[entryExt] = (extHistogram[entryExt] || 0) + 1;
        }
        i += 45 + nameLen;
      }
    }
  }

  // Fallback to Local File Headers (PK\x03\x04) if central directory wasn't in slice
  if (entries.length === 0) {
    for (let i = 0; i + 30 <= bytes.length && entries.length < 120; i++) {
      if (
        bytes[i] === 0x50 &&
        bytes[i + 1] === 0x4b &&
        bytes[i + 2] === 0x03 &&
        bytes[i + 3] === 0x04
      ) {
        const nameLen = readUInt16LE(bytes, i + 26);
        if (nameLen > 0 && nameLen < 260 && i + 30 + nameLen <= bytes.length) {
          const entryName = readAscii(bytes, i + 30, nameLen);
          if (entryName && !entryName.endsWith('/')) {
            entries.push(entryName);
            const entryExt = getFileExtension(entryName) || 'other';
            extHistogram[entryExt] = (extHistogram[entryExt] || 0) + 1;
          }
          i += 29 + nameLen;
        }
      }
    }
  }

  const hasKorgFiles = entries.some((e) => /\.(pcg|sty|kmp|pcm|sng|pad)$/i.test(e)) || ext === 'set';
  const hasYamahaFiles = entries.some((e) => /\.(prs|sst|bcs|uvn|ppf|cpi)$/i.test(e));
  const brandGuess: SynthAnalysisReport['brandGuess'] =
    hasKorgFiles && hasYamahaFiles
      ? 'Multi-Brand'
      : hasKorgFiles
        ? 'Korg'
        : hasYamahaFiles
          ? 'Yamaha'
          : 'Unknown';

  const summaryExt = Object.entries(extHistogram)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, v]) => `.${k.toUpperCase()} (${v})`)
    .join('، ');

  return {
    fileName,
    extension: ext,
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: 'korg_set_zip',
    brandGuess,
    headerSignature: 'PKZIP',
    details: {
      totalEntriesInspected: entries.length,
      extensionBreakdown: extHistogram,
    },
    extractedNames: entries.slice(0, 24),
    summaryLinesAr: [
      `النوع: حزمة/أرشيف سيت أورج (${ext.toUpperCase()}) — ${formatSizeLabel(sizeBytes)}`,
      entries.length > 0
        ? `تم رصد ${entries.length} ملف داخلي: ${summaryExt}`
        : 'أرشيف مضغوط (ZIP) — جاهز للمراجعة والتوجيه.',
      entries.length > 0 ? `أبرز الملفات: ${entries.slice(0, 8).join('، ')}` : '',
    ].filter(Boolean),
    summaryLinesEn: [
      `Type: Arranger SET/ZIP Bundle (.${ext.toUpperCase()}) — ${formatSizeLabel(sizeBytes)}`,
      entries.length > 0
        ? `Inspected ${entries.length} inner file(s): ${Object.entries(extHistogram)
            .slice(0, 8)
            .map(([k, v]) => `.${k.toUpperCase()}(${v})`)
            .join(', ')}`
        : 'ZIP archive ready for inspection.',
    ],
  };
}

export function inspectWavHeader(bytes: Uint8Array, fileName: string, sizeBytes: number): SynthAnalysisReport | null {
  if (bytes.length < 44) return null;
  const riff = readAscii(bytes, 0, 4);
  const wave = readAscii(bytes, 8, 4);
  if (riff !== 'RIFF' || wave !== 'WAVE') return null;

  const audioFormat = readUInt16LE(bytes, 20);
  const channels = readUInt16LE(bytes, 22);
  const sampleRate = readUInt32LE(bytes, 24);
  const byteRate = readUInt32LE(bytes, 28);
  const bitsPerSample = readUInt16LE(bytes, 34);
  const durationSec = byteRate > 0 ? Number(((sizeBytes - 44) / byteRate).toFixed(2)) : null;

  return {
    fileName,
    extension: 'wav',
    sizeBytes,
    sizeLabel: formatSizeLabel(sizeBytes),
    category: 'audio_wav',
    brandGuess: 'Audio',
    headerSignature: 'RIFF/WAVE',
    details: {
      pcmFormat: audioFormat === 1 ? 'PCM' : `Format ${audioFormat}`,
      channels,
      sampleRateHz: sampleRate,
      bitsPerSample,
      durationSec,
    },
    summaryLinesAr: [
      `ملف صوت WAV (${channels === 1 ? 'Mono' : 'Stereo'}) — ${sampleRate} Hz / ${bitsPerSample}-bit`,
      durationSec !== null ? `المدة التقديرية: ${durationSec} ثانية` : '',
    ].filter(Boolean),
    summaryLinesEn: [
      `WAV Audio (${channels === 1 ? 'Mono' : 'Stereo'}) — ${sampleRate} Hz / ${bitsPerSample}-bit`,
      durationSec !== null ? `Duration: ~${durationSec}s` : '',
    ].filter(Boolean),
  };
}

function formatTechnicalSummaryForGemini(report: SynthAnalysisReport): string {
  return [
    `[Local Binary & Header Inspection Report]`,
    `File: ${report.fileName} (${report.sizeLabel}, ext: .${report.extension})`,
    `Detected Category: ${report.category} | Brand Guess: ${report.brandGuess} | Header Signature: ${report.headerSignature}`,
    `Structured Metadata: ${JSON.stringify(report.details)}`,
    report.extractedNames && report.extractedNames.length > 0
      ? `Sample Internal Names/Entries: ${report.extractedNames.slice(0, 20).join(' | ')}`
      : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export async function analyzeSelectedFileForCopilot(
  file: File,
  forcedKind?: 'image' | 'video' | 'auto'
): Promise<AnalyzedAttachment> {
  const { kind, mimeType, ext } = inferAttachmentKindAndMime(file, forcedKind);
  const sizeLabel = formatSizeLabel(file.size);
  const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;

  // 1. IMAGE / VIDEO / AUDIO -> Send via Gemini Multimodal inlineData
  if (kind === 'image' || kind === 'video' || kind === 'audio') {
    if (file.size > MAX_INLINE_MEDIA_BYTES && kind !== 'image') {
      throw new Error(
        `حجم الملف (${sizeLabel}) كبير جداً — الحد الأقصى للمعاينة المباشرة هو 20 MB.`
      );
    }

    const previewUrl = URL.createObjectURL(file);
    let inlineData: MediaInlineData;
    if (kind === 'image') {
      inlineData = await compressImageIfNeeded(file, mimeType);
    } else {
      const data = await readBlobAsBase64(file);
      inlineData = { mimeType, data };
    }

    let wavReport: SynthAnalysisReport | undefined;
    if (kind === 'audio' && ext === 'wav') {
      const headSlice = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
      wavReport = inspectWavHeader(headSlice, file.name, file.size) || undefined;
    }

    return {
      id,
      kind,
      fileName: file.name,
      extension: ext,
      mimeType: inlineData.mimeType,
      sizeBytes: file.size,
      sizeLabel,
      previewUrl,
      inlineData,
      fileAnalysisReport: wavReport,
      technicalSummaryText: wavReport ? formatTechnicalSummaryForGemini(wavReport) : undefined,
      badgeText:
        kind === 'image'
          ? `📷 صورة · ${sizeLabel}`
          : kind === 'video'
            ? `🎬 فيديو · ${sizeLabel}`
            : `🎵 صوت · ${sizeLabel}`,
    };
  }

  // 2. SYNTH / MIDI / SET / BINARY FILE -> Run Browser-Side Binary & Header Inspector
  let bytes: Uint8Array;
  if (file.size <= MAX_SYNTH_DIRECT_READ_BYTES) {
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    // Read front 1 MB + tail 512 KB (covers ZIP Central Directory + header markers)
    const head = new Uint8Array(await file.slice(0, 1024 * 1024).arrayBuffer());
    const tail = new Uint8Array(await file.slice(Math.max(0, file.size - 512 * 1024)).arrayBuffer());
    bytes = new Uint8Array(head.length + tail.length);
    bytes.set(head, 0);
    bytes.set(tail, head.length);
  }

  let report: SynthAnalysisReport;
  const sig2 = readAscii(bytes, 0, 2);
  const sig4 = readAscii(bytes, 0, 4);

  if (ext === 'zip' || ext === 'set' || sig2 === 'PK') {
    report = inspectZipArchiveBinary(bytes, file.name, file.size);
  } else if (ext === 'syx' || (bytes.length > 0 && bytes[0] === 0xf0)) {
    report = inspectSysexBinary(bytes, file.name, file.size);
  } else if (ext === 'mid' || ext === 'midi' || ext === 'kar' || ext === 'sty' || ext === 'prs' || ext === 'sst' || sig4 === 'MThd') {
    report = inspectMidiBinary(bytes, file.name, file.size);
  } else if (
    ext === 'pcg' ||
    ext === 'combi' ||
    ext === 'prg' ||
    ext === 'kmp' ||
    ext === 'ksc' ||
    ext === 'ksf' ||
    ext === 'pcm' ||
    sig4 === 'KORG'
  ) {
    report = inspectKorgBinary(bytes, file.name, file.size);
  } else if (ext === 'txt' || ext === 'json' || ext === 'xml' || ext === 'csv') {
    const snippet = readAscii(bytes, 0, Math.min(bytes.length, 3000));
    report = {
      fileName: file.name,
      extension: ext,
      sizeBytes: file.size,
      sizeLabel,
      category: 'text',
      brandGuess: 'Unknown',
      headerSignature: 'TEXT',
      details: { snippetPreview: snippet.slice(0, 1800) },
      summaryLinesAr: [`ملف نصي/إعدادات .${ext.toUpperCase()} (${sizeLabel}) تمت قراءته بنجاح.`],
      summaryLinesEn: [`Text/config file .${ext.toUpperCase()} (${sizeLabel}) loaded for analysis.`],
    };
  } else {
    const strings = extractReadableStrings(bytes, 4, 20);
    report = {
      fileName: file.name,
      extension: ext || 'bin',
      sizeBytes: file.size,
      sizeLabel,
      category: 'binary',
      brandGuess: strings.some((s) => /korg|pa[345]x|kronos/i.test(s))
        ? 'Korg'
        : strings.some((s) => /yamaha|genos|a5000|sff/i.test(s))
          ? 'Yamaha'
          : 'Unknown',
      headerSignature: sig4,
      details: {
        headerAscii: sig4,
        firstBytesHex: Array.from(bytes.subarray(0, 16))
          .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
          .join(' '),
        readableStrings: strings.slice(0, 12),
      },
      extractedNames: strings,
      summaryLinesAr: [
        `ملف ثنائي (.${(ext || 'bin').toUpperCase()}) بحجم ${sizeLabel} — الترويسة: "${sig4}"`,
        strings.length > 0 ? `نصوص داخلية مقروءة: ${strings.slice(0, 6).join('، ')}` : '',
      ].filter(Boolean),
      summaryLinesEn: [
        `Binary file (.${(ext || 'bin').toUpperCase()}, ${sizeLabel}) — Header: "${sig4}"`,
        strings.length > 0 ? `Readable markers: ${strings.slice(0, 6).join(', ')}` : '',
      ].filter(Boolean),
    };
  }

  return {
    id,
    kind: 'synth',
    fileName: file.name,
    extension: ext,
    mimeType,
    sizeBytes: file.size,
    sizeLabel,
    fileAnalysisReport: report,
    technicalSummaryText: formatTechnicalSummaryForGemini(report),
    badgeText: `📂 ${file.name} · ${report.brandGuess !== 'Unknown' ? `${report.brandGuess} · ` : ''}${sizeLabel}`,
  };
}
