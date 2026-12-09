import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import {
  KorgSetFileEntry,
  LoadedKorgSet,
  IndividualSoundEntry,
  inspectIndividualSoundsInBinaryFile,
  inspectKorgFileHeader,
  isHiddenOsMetadataPath,
  readSetFromFileList,
  readSetFromZip,
  resolveDependenciesFromSourceSet,
  triggerWebBlobDownload,
  uint8ArrayToBase64,
} from './korgSetEngine';

export type KorgSampleCategory = 'instrument' | 'drum';

export interface ExtractedKorgAudioSample {
  id: string;
  name: string;
  displayTitle: string;
  instrumentName: string | null;
  multisampleName: string | null;
  programName: string | null;
  sampleCategory: KorgSampleCategory;
  rootKeyMidi: number | null;
  rootKeyLabel: string | null;
  sourceFileName: string;
  sourceRelativePath: string;
  sourceSampleRate: number;
  targetSampleRate: 44100;
  bitDepth: 16;
  channels: 1;
  byteOffset: number;
  rawPcmByteLength: number;
  sampleCount: number;
  durationSeconds: number;
  sizeKb: number;
  peakAmplitude: number;
  wasDecompressed: boolean;
  wavBytes: Uint8Array;
  wavBlob: Blob;
  suggestedFileName: string;
}

const DRUM_OR_KIT_KEYWORD_RE =
  /(?:^|[\s_\-./])(DRUM|DRUMS|DK|KIT|PERC|PERCUSSION|TABLA|DARBUKA|DERBAKE|DERBUKA|DOUM|DUM|TAK|TEK|RIQ|RIQQ|DAFF|DEF|BENDIR|MAZHAR|KICK|BD|SNARE|SD|HIHAT|HH|HAT|CLAP|RIM|TOM|CYMBAL|CRASH|RIDE|SHAKER|TAMB|TAMBOURINE|CONGA|BONGO|CAJON|TIMBALE|AGOGO|COWBELL|MARACA|GUIRO|CLAVE|ZILL|SAGAT|RAQ|USERDK|D_KIT)(?:$|[\s_\-./0-9])/i;

const MELODIC_INSTRUMENT_KEYWORD_RE =
  /(?:^|[\s_\-./])(OUD|UD|VIOLIN|VIOLINS|VLN|STRINGS|STR|STRG|NAY|NEY|KAWALA|QANUN|KANUN|PIANO|EP|EPNO|ACCORDION|ACCORD|SAX|CLARINET|FLUTE|OBOE|BASSOON|TRUMPET|TROMBONE|BRASS|GUITAR|GTR|ORGAN|ORG|SYNTH|LEAD|PAD|CHOIR|VOX|BASS|SAZ|BAGLAMA|BAZOUKI|BOUZOUKI|ZURNA|MEJWIZ|MIJWIZ|RABABA|REBABA|KEMANCHE|KAMANCHA|TAR|SETAR|SITAR|HARP|CELLO|VIOLA|MANDOLIN|MARIMBA|VIBES|SOLO)(?:$|[\s_\-./0-9])/i;

export function classifySampleCategory(info: {
  name?: string | null;
  instrumentName?: string | null;
  multisampleName?: string | null;
  programName?: string | null;
  sourceFileName?: string | null;
  rootKeyMidi?: number | null;
  durationSeconds: number;
}): KorgSampleCategory {
  const combinedText = [
    info.programName || '',
    info.instrumentName || '',
    info.multisampleName || '',
    info.name || '',
    info.sourceFileName || '',
  ]
    .join(' ')
    .trim();

  const hasDrumKeyword = DRUM_OR_KIT_KEYWORD_RE.test(combinedText);
  const hasMelodicKeyword = MELODIC_INSTRUMENT_KEYWORD_RE.test(combinedText);

  if (hasDrumKeyword && (!hasMelodicKeyword || info.durationSeconds < 0.75)) {
    return 'drum';
  }
  if (hasMelodicKeyword && info.durationSeconds >= 0.28) {
    return 'instrument';
  }
  if (info.rootKeyMidi != null && info.durationSeconds >= 0.35 && !hasDrumKeyword) {
    return 'instrument';
  }
  if (info.durationSeconds < 0.45) {
    return 'drum';
  }
  return 'instrument';
}

export interface KorgPcmExtractionResult {
  sourceEntry: KorgSetFileEntry;
  samples: ExtractedKorgAudioSample[];
  errorAr: string | null;
  errorEn: string | null;
}

export interface BatchExtractorOutcome {
  sourceLabel: string;
  filesScanned: number;
  samples: ExtractedKorgAudioSample[];
  skippedEncryptedFiles: string[];
  errorAr: string | null;
  errorEn: string | null;
}

const VALID_KORG_SAMPLE_RATES = new Set([
  8000, 11025, 12000, 16000, 22050, 24000, 31250, 32000, 44100, 48000, 64000, 88200, 96000,
]);

const NOISE_SAMPLE_NAMES = new Set([
  'KORG', 'KORF', 'PCM1', 'KMP1', 'KSF1', 'SMP1', 'SMD1', 'KSD1', 'KSD2',
  'DSP1', 'MSP1', 'MNO1', 'RLP1', 'PDL1', 'KSC1',
  'OC31', 'OC32', 'DATA', 'SDAT', 'WAVE', 'RIFF', 'FMT ', 'SMPL', 'HEAD',
  'HEADER', 'ZLIB', 'KCP1', 'COMP', 'ENCR', 'KCRYPT', 'PA3X', 'PA4X',
  'PA5X', 'PA600', 'PA700', 'PA900', 'PA1000', 'KRONOS', 'USER', 'EMPTY', 'NONE',
]);

function stripExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiNoteToNoteName(midiNote: number | null | undefined): string | null {
  if (midiNote === null || midiNote === undefined || !Number.isInteger(midiNote)) return null;
  if (midiNote < 12 || midiNote > 115) return null;
  const noteName = NOTE_NAMES_SHARP[midiNote % 12];
  const octave = Math.floor(midiNote / 12) - 1;
  return `${noteName}${octave}`;
}

function parseExplicitNoteFromLabel(label: string): { midi: number; label: string } | null {
  const m = label.match(/(?:^|[\s_\-.(])([A-Ga-g])([#b]?)(-1|[0-8])(?=$|[\s_\-.)])/);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const accidental = m[2];
  const octave = parseInt(m[3], 10);
  const baseMap: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  let semitone = baseMap[letter];
  if (semitone === undefined) return null;
  if (accidental === '#') semitone += 1;
  else if (accidental === 'b') semitone -= 1;
  const midi = (octave + 1) * 12 + semitone;
  const canonical = midiNoteToNoteName(midi);
  if (!canonical) return null;
  return { midi, label: canonical };
}

function buildDisplayTitleForSample(
  instrumentName: string | null,
  sampleName: string,
  sourceFileName: string,
  samplesInSameFile: number
): string {
  const cleanInst = instrumentName?.trim() || null;
  const fileStemUpper = stripExtension(sourceFileName).toUpperCase();
  const sampleUpper = sampleName.trim().toUpperCase();
  const isGenericSample =
    !sampleName.trim() ||
    /^SAMPLE_\d+$/i.test(sampleName.trim()) ||
    sampleUpper === fileStemUpper;

  if (cleanInst) {
    if (samplesInSameFile > 1 && !isGenericSample && sampleUpper !== cleanInst.toUpperCase()) {
      return `${cleanInst} — ${sampleName}`;
    }
    if (cleanInst.toUpperCase() !== fileStemUpper) {
      return `${cleanInst} — ${sourceFileName}`;
    }
    return sourceFileName;
  }

  if (!isGenericSample) {
    return `${sampleName} — ${sourceFileName}`;
  }
  return sampleName || sourceFileName;
}

export function sanitizeWavFileName(rawName: string, fallback: string = 'KORG_SAMPLE'): string {
  const cleaned = rawName
    .replace(/\.wav$/i, '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
    .replace(/\s+/g, ' ')
    .trim();
  const base = cleaned.length > 0 ? cleaned.slice(0, 64) : fallback;
  return `${base}.wav`;
}

function readAscii(bytes: Uint8Array, start: number, len: number): string {
  const end = Math.min(bytes.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b >= 32 && b <= 126) out += String.fromCharCode(b);
  }
  return out.trim();
}

function isCleanSampleLabel(label: string): boolean {
  const s = label.trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 24) return false;
  if (!/[A-Za-z0-9]/.test(s) || !/[A-Za-z]/.test(s)) return false;
  if (/[^A-Za-z0-9 _\-.+#()/']/.test(s)) return false;
  const upper = s.toUpperCase();
  if (NOISE_SAMPLE_NAMES.has(upper)) return false;
  if (/^(.)\1{2,}$/.test(upper)) return false;
  return true;
}

function matchTagAt(bytes: Uint8Array, offset: number, tag: string): boolean {
  if (offset < 0 || offset + tag.length > bytes.length) return false;
  for (let i = 0; i < tag.length; i++) {
    if (bytes[offset + i] !== tag.charCodeAt(i)) return false;
  }
  return true;
}

function readU32BE(view: DataView, offset: number): number {
  if (offset < 0 || offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, false);
}

function readU32LE(view: DataView, offset: number): number {
  if (offset < 0 || offset + 4 > view.byteLength) return 0;
  return view.getUint32(offset, true);
}

function findTagOffset(bytes: Uint8Array, tag: string, start: number, maxEnd: number): number {
  const limit = Math.min(bytes.length - tag.length, maxEnd);
  for (let i = Math.max(0, start); i <= limit; i++) {
    if (matchTagAt(bytes, i, tag)) return i;
  }
  return -1;
}

/**
 * Verifies whether a byte region contains real 16-bit signed PCM audio (Big-Endian Korg standard
 * or Little-Endian linear PCM) rather than ASCII text, zero padding, or high-entropy encrypted noise.
 */
function analyzeBigEndianPcmRegion(
  bytes: Uint8Array,
  start: number,
  lengthBytes: number
): {
  isValidAudio: boolean;
  isLittleEndian: boolean;
  peak: number;
  rms: number;
  beScore: number;
  leScore: number;
} {
  const safeStart = Math.max(0, start);
  const safeLen = Math.min(lengthBytes, bytes.length - safeStart) & ~1;
  if (safeLen < 128) {
    return { isValidAudio: false, isLittleEndian: false, peak: 0, rms: 0, beScore: 0, leScore: 0 };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset + safeStart, safeLen);
  const totalSamples = safeLen / 2;
  const checkSamples = Math.min(totalSamples, 16384);
  const step = totalSamples > checkSamples ? Math.max(1, Math.floor(totalSamples / checkSamples)) : 1;

  let peakBE = 0;
  let peakLE = 0;
  let sumSqBE = 0;
  let sumSqLE = 0;
  let diffBE = 0;
  let diffLE = 0;
  let count = 0;
  let prevBE = view.getInt16(0, false);
  let prevLE = view.getInt16(0, true);
  let asciiCount = 0;

  for (let s = 0; s < totalSamples; s += step) {
    const bytePos = s * 2;
    const sampleBE = view.getInt16(bytePos, false);
    const sampleLE = view.getInt16(bytePos, true);
    const absBE = Math.abs(sampleBE);
    const absLE = Math.abs(sampleLE);
    if (absBE > peakBE) peakBE = absBE;
    if (absLE > peakLE) peakLE = absLE;
    sumSqBE += sampleBE * sampleBE;
    sumSqLE += sampleLE * sampleLE;

    if (s > 0 && step === 1) {
      diffBE += Math.abs(sampleBE - prevBE);
      diffLE += Math.abs(sampleLE - prevLE);
    } else if (s + 1 < totalSamples) {
      const nextBE = view.getInt16((s + 1) * 2, false);
      const nextLE = view.getInt16((s + 1) * 2, true);
      diffBE += Math.abs(nextBE - sampleBE);
      diffLE += Math.abs(nextLE - sampleLE);
    }
    prevBE = sampleBE;
    prevLE = sampleLE;

    const b0 = bytes[safeStart + bytePos];
    const b1 = bytes[safeStart + bytePos + 1];
    if ((b0 >= 0x20 && b0 <= 0x7e) || b0 === 0x00) asciiCount++;
    if ((b1 >= 0x20 && b1 <= 0x7e) || b1 === 0x00) asciiCount++;
    count++;
  }

  const rmsBE = count > 0 ? Math.sqrt(sumSqBE / count) : 0;
  const rmsLE = count > 0 ? Math.sqrt(sumSqLE / count) : 0;
  const avgDiffBE = count > 0 ? diffBE / count : 0;
  const avgDiffLE = count > 0 ? diffLE / count : 0;
  const isLittleEndian = avgDiffLE < avgDiffBE * 0.72 && avgDiffLE < 15000;
  const peak = isLittleEndian ? peakLE : peakBE;
  const rms = isLittleEndian ? rmsLE : rmsBE;
  const bestDiff = isLittleEndian ? avgDiffLE : avgDiffBE;
  const otherDiff = isLittleEndian ? avgDiffBE : avgDiffLE;

  const mostlyAsciiOrZero = count > 0 && asciiCount / (count * 2) > 0.94 && peak < 18000;
  const notEncryptedWhiteNoise = bestDiff < 16800 && (bestDiff <= otherDiff * 0.88 || bestDiff < 9500);
  const isValidAudio = peak >= 48 && rms >= 10 && !mostlyAsciiOrZero && notEncryptedWhiteNoise;

  return {
    isValidAudio,
    isLittleEndian,
    peak,
    rms,
    beScore: avgDiffBE,
    leScore: avgDiffLE,
  };
}

function swap16BitToBigEndian(leBytes: Uint8Array): Uint8Array {
  const evenLen = leBytes.byteLength & ~1;
  const out = new Uint8Array(evenLen);
  for (let i = 0; i < evenLen; i += 2) {
    out[i] = leBytes[i + 1];
    out[i + 1] = leBytes[i];
  }
  return out;
}

/**
 * Decodes genuine raw Korg Big-Endian PCM bytes (16-bit Mono/Stereo or 8-bit Mono/Stereo)
 * into Int16Array Mono, optionally resamples linearly to 44100 Hz if source rate differs,
 * and writes a 100% compliant 16-bit Little-Endian Mono 44100 Hz RIFF/WAVE file.
 */
export function buildWavFromBigEndianPcm(
  pcmBytes: Uint8Array,
  sourceSampleRate: number = 44100,
  sourceBitDepth: 8 | 16 = 16,
  sourceChannels: 1 | 2 = 1
): {
  wavBytes: Uint8Array;
  wavBlob: Blob;
  sampleCount: number;
  durationSeconds: number;
  peakAmplitude: number;
} {
  const bytesPerSample = sourceBitDepth === 8 ? 1 : 2;
  const frameStride = bytesPerSample * sourceChannels;
  const frameCount = Math.floor(pcmBytes.byteLength / frameStride);
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, frameCount * frameStride);

  const validSrcRate = VALID_KORG_SAMPLE_RATES.has(sourceSampleRate)
    ? sourceSampleRate
    : 44100;

  const srcSamples = new Int16Array(frameCount);
  let peakAmplitude = 0;

  for (let i = 0; i < frameCount; i++) {
    const off = i * frameStride;
    let monoVal = 0;

    if (sourceBitDepth === 8) {
      if (sourceChannels === 2) {
        const l = view.getInt8(off) * 256;
        const r = view.getInt8(off + 1) * 256;
        monoVal = Math.round((l + r) * 0.5);
      } else {
        monoVal = view.getInt8(off) * 256;
      }
    } else {
      if (sourceChannels === 2) {
        const l = view.getInt16(off, false);
        const r = view.getInt16(off + 2, false);
        monoVal = Math.round((l + r) * 0.5);
      } else {
        monoVal = view.getInt16(off, false);
      }
    }

    const clamped = Math.max(-32768, Math.min(32767, monoVal));
    srcSamples[i] = clamped;
    const absVal = clamped < 0 ? -clamped : clamped;
    if (absVal > peakAmplitude) peakAmplitude = absVal;
  }

  let outSamples: Int16Array;
  if (validSrcRate === 44100 || frameCount < 2) {
    outSamples = srcSamples;
  } else {
    const ratio = 44100 / validSrcRate;
    const outCount = Math.max(1, Math.round(frameCount * ratio));
    outSamples = new Int16Array(outCount);
    const step = (frameCount - 1) / Math.max(1, outCount - 1);
    for (let i = 0; i < outCount; i++) {
      const pos = i * step;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = srcSamples[idx];
      const s1 = idx + 1 < frameCount ? srcSamples[idx + 1] : s0;
      const interp = Math.round(s0 + (s1 - s0) * frac);
      outSamples[i] = Math.max(-32768, Math.min(32767, interp));
    }
  }

  const targetCount = outSamples.length;
  const dataByteLength = targetCount * 2;
  const totalWavBytes = 44 + dataByteLength;
  const wavBuffer = new ArrayBuffer(totalWavBytes);
  const wavView = new DataView(wavBuffer);
  const wavBytes = new Uint8Array(wavBuffer);

  // Standard 44-byte RIFF / WAVE Header (16-bit Little-Endian Mono @ 44100 Hz)
  wavBytes[0] = 0x52; wavBytes[1] = 0x49; wavBytes[2] = 0x46; wavBytes[3] = 0x46; // "RIFF"
  wavView.setUint32(4, 36 + dataByteLength, true);
  wavBytes[8] = 0x57; wavBytes[9] = 0x41; wavBytes[10] = 0x56; wavBytes[11] = 0x45; // "WAVE"
  wavBytes[12] = 0x66; wavBytes[13] = 0x6d; wavBytes[14] = 0x74; wavBytes[15] = 0x20; // "fmt "
  wavView.setUint32(16, 16, true); // PCM fmt chunk size
  wavView.setUint16(20, 1, true); // AudioFormat = 1 (Linear PCM)
  wavView.setUint16(22, 1, true); // NumChannels = 1 (Mono)
  wavView.setUint32(24, 44100, true); // SampleRate = 44100 Hz
  wavView.setUint32(28, 88200, true); // ByteRate = 44100 * 1 * 2
  wavView.setUint16(32, 2, true); // BlockAlign = 2
  wavView.setUint16(34, 16, true); // BitsPerSample = 16
  wavBytes[36] = 0x64; wavBytes[37] = 0x61; wavBytes[38] = 0x74; wavBytes[39] = 0x61; // "data"
  wavView.setUint32(40, dataByteLength, true);

  for (let i = 0; i < targetCount; i++) {
    wavView.setInt16(44 + i * 2, outSamples[i], true);
  }

  return {
    wavBytes,
    wavBlob: new Blob([wavBytes], { type: 'audio/wav' }),
    sampleCount: targetCount,
    durationSeconds: targetCount / 44100,
    peakAmplitude,
  };
}

/**
 * Attempts real zlib decompression if a Korg Kronos/Pa4X/Pa1000 container holds
 * standard zlib streams (0x78 0x9C / 0x78 0xDA / 0x78 0x01 / 0x78 0x5E).
 */
async function tryDecompressZlibPcm(bytes: Uint8Array): Promise<{
  bytes: Uint8Array;
  wasDecompressed: boolean;
}> {
  if (typeof DecompressionStream === 'undefined' || bytes.length < 24) {
    return { bytes, wasDecompressed: false };
  }

  const candidateOffsets = [0, 8, 12, 16, 20, 24, 32, 48, 64];
  for (const off of candidateOffsets) {
    if (off + 6 >= bytes.length) continue;
    const b0 = bytes[off];
    const b1 = bytes[off + 1];
    // Strict RFC 1950 zlib header validation: CM=8, CINFO<=7, (CMF*256+FLG) % 31 === 0
    if (
      b0 === 0x78 &&
      (b1 === 0x9c || b1 === 0xda || b1 === 0x01 || b1 === 0x5e) &&
      ((b0 * 256 + b1) % 31 === 0)
    ) {
      try {
        const compressedSlice = new Uint8Array(bytes.subarray(off));
        const ds = new DecompressionStream('deflate');
        const inflated = await new Response(
          new Blob([compressedSlice]).stream().pipeThrough(ds)
        ).arrayBuffer();
        const out = new Uint8Array(inflated);
        if (out.byteLength >= 256) {
          return { bytes: out, wasDecompressed: true };
        }
      } catch {
        // Continue checking other offsets
      }
    }
  }

  return { bytes, wasDecompressed: false };
}

interface RawDetectedSampleBlock {
  name: string;
  byteOffset: number;
  byteLength: number;
  sampleRate: number;
  bitDepth: 8 | 16;
  channels: 1 | 2;
  rootKeyMidi?: number | null;
  isLittleEndian?: boolean;
}

function detectSampleRateInWindow(bytes: Uint8Array, start: number, end: number): number {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(bytes.length - 4, end);

  for (let i = safeStart; i <= safeEnd; i++) {
    const u32BE = view.getUint32(i, false);
    if (VALID_KORG_SAMPLE_RATES.has(u32BE)) return u32BE;
    const u32LE = view.getUint32(i, true);
    if (VALID_KORG_SAMPLE_RATES.has(u32LE)) return u32LE;
    const u16BE = view.getUint16(i, false);
    if (VALID_KORG_SAMPLE_RATES.has(u16BE)) return u16BE;
    const u16LE = view.getUint16(i, true);
    if (VALID_KORG_SAMPLE_RATES.has(u16LE)) return u16LE;
  }
  return 44100;
}

function findPcmPayloadStart(bytes: Uint8Array, minOffset: number, maxScanEnd: number): number {
  const limit = Math.min(bytes.length - 256, maxScanEnd);
  const probeSize = 1024;
  for (let off = Math.max(0, minOffset & ~1); off <= limit; off += 16) {
    const check = analyzeBigEndianPcmRegion(
      bytes,
      off,
      Math.min(probeSize, bytes.length - off)
    );
    if (check.isValidAudio) {
      return off;
    }
  }
  return Math.max(0, minOffset & ~1);
}

const STRICT_OFFICIAL_KORG_CONTAINER_TAGS = new Set([
  'SMP1', 'SMD1', 'KMP1', 'KORF', 'KORG', 'PCM1', 'KSF1', 'KSD1', 'KSD2', 'OC31', 'OC32',
]);

function hasOfficialKorgSubChunkInside(bytes: Uint8Array, startOffset: number, limitOffset: number): boolean {
  const safeEnd = Math.min(bytes.length - 8, limitOffset);
  for (let p = Math.max(0, startOffset); p <= safeEnd; p++) {
    const b = bytes[p];
    if (b !== 0x53 && b !== 0x4b && b !== 0x50 && b !== 0x4f && b !== 0x4d && b !== 0x52) {
      continue;
    }
    if (
      matchTagAt(bytes, p, 'SMP1') ||
      matchTagAt(bytes, p, 'SMD1') ||
      matchTagAt(bytes, p, 'KMP1') ||
      matchTagAt(bytes, p, 'KORF') ||
      matchTagAt(bytes, p, 'KORG') ||
      matchTagAt(bytes, p, 'PCM1') ||
      matchTagAt(bytes, p, 'KSF1') ||
      matchTagAt(bytes, p, 'KSD1') ||
      matchTagAt(bytes, p, 'KSD2') ||
      matchTagAt(bytes, p, 'OC31') ||
      matchTagAt(bytes, p, 'OC32') ||
      matchTagAt(bytes, p, 'MSP1') ||
      matchTagAt(bytes, p, 'RLP1')
    ) {
      return true;
    }
  }
  return false;
}

function readOfficialHeaderMetadata(
  bytes: Uint8Array,
  headerStart: number,
  payloadStart: number,
  fallbackName: string
): { name: string; sampleRate: number; rootKeyMidi: number | null } {
  let detectedName = '';
  const scanNameEnd = Math.min(payloadStart, headerStart + 160);
  for (let o = headerStart + 8; o < scanNameEnd; o++) {
    const b = bytes[o];
    const prev = o > 0 ? bytes[o - 1] : 0;
    const isAlnum =
      (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39);
    if (isAlnum && (prev === 0x00 || prev < 0x20 || o === headerStart + 8)) {
      const cand = readAscii(bytes, o, 24);
      if (isCleanSampleLabel(cand)) {
        detectedName = cand;
        break;
      }
    }
  }

  const finalName = detectedName || fallbackName;
  const sampleRate = detectSampleRateInWindow(
    bytes,
    headerStart + 8,
    Math.min(payloadStart, headerStart + 128)
  );
  let rootKeyMidi: number | null = parseExplicitNoteFromLabel(finalName)?.midi ?? null;
  if (rootKeyMidi === null) {
    const rkLimit = Math.min(bytes.length - 2, payloadStart, headerStart + 96);
    for (let k = headerStart + 8; k <= rkLimit; k++) {
      if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
        rootKeyMidi = bytes[k] & 0x7f;
        break;
      }
    }
  }

  return { name: finalName, sampleRate, rootKeyMidi };
}

function countZeroBytes(bytes: Uint8Array, start: number, end: number): number {
  let zeros = 0;
  const safeEnd = Math.min(bytes.length, end);
  for (let i = Math.max(0, start); i < safeEnd; i++) {
    if (bytes[i] === 0) zeros++;
  }
  return zeros;
}

function isLikelyKorgHeaderTagAt(bytes: Uint8Array, pos: number, tag: string): boolean {
  if (pos === 0) return true;
  if (pos + 16 >= bytes.length) return false;

  // Real Korg Pa / Kronos sample headers contain null-padded ASCII names / BE fields or SMD1/DATA markers
  const windowEnd = Math.min(bytes.length, pos + 64);
  const zeroCount = countZeroBytes(bytes, pos + 4, windowEnd);
  if (tag === 'SMP1') {
    if (zeroCount >= 2) return true;
    for (let s = pos + 12; s <= Math.min(bytes.length - 4, pos + 160); s++) {
      if (matchTagAt(bytes, s, 'SMD1') || matchTagAt(bytes, s, 'DATA') || matchTagAt(bytes, s, 'SDAT')) {
        return true;
      }
    }
    return false;
  }

  return pos % 2 === 0 && zeroCount >= 2;
}

/**
 * Strict Official Korg Binary Chunk Scanner (ZERO fixed-size 320 KB cutting or silence guessing).
 * Finds ALL sequential official Korg headers (`SMP1`, `KORF`, `KORG`, `KMP1`, `PCM1`, `KSF1`,
 * `KSD1`, `KSD2`, `OC31`, `OC32`, `SMD1`, `RIFF/WAVE`) inside a `.PCM` / `.KSF` / `.KMP` file
 * and extracts each sample strictly by its real boundary:
 * - If `SMP1` + `SMD1` declares valid sample frames, slices `[smdPos + 20, min(end, nextHeader))`.
 * - Otherwise slices from `+64` bytes after header `i` strictly up to the start of header `i + 1` (or EOF).
 */
function scanStrictOfficialKorgBinaryChunks(
  bytes: Uint8Array,
  entry: KorgSetFileEntry,
  hintNames: string[]
): RawDetectedSampleBlock[] {
  if (bytes.length < 160) return [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const stem = stripExtension(entry.fileName);
  const found: RawDetectedSampleBlock[] = [];
  const usedRanges: Array<{ start: number; end: number }> = [];

  const recordNonOverlapping = (block: RawDetectedSampleBlock): boolean => {
    const start = block.byteOffset;
    const end = block.byteOffset + block.byteLength;
    if (block.byteLength < 128 || end > bytes.length) return false;
    if (usedRanges.some((r) => start < r.end && end > r.start)) return false;
    usedRanges.push({ start, end });
    found.push(block);
    return true;
  };

  // Optional KORF offset directory table at offset 0x10..0x40 when targets point to raw audio (no inner SMP1/KORF tags)
  if (matchTagAt(bytes, 0, 'KORF') || matchTagAt(bytes, 0, 'KORG')) {
    for (const littleEndian of [false, true]) {
      for (const baseStart of [0x10, 0x18, 0x20, 0x24, 0x30, 0x40]) {
        if (baseStart + 16 >= bytes.length) continue;
        const offsets: number[] = [];
        for (let p = baseStart; p + 4 <= Math.min(bytes.length, 4096); p += 4) {
          const val = view.getUint32(p, littleEndian);
          if (val === 0) break;
          if (val >= baseStart + 16 && val < bytes.length - 128 && (val & 1) === 0) {
            if (offsets.length === 0 || val - offsets[offsets.length - 1] >= 256) {
              offsets.push(val);
            } else {
              break;
            }
          } else {
            break;
          }
        }
        if (offsets.length >= 2) {
          const anyTargetHasOfficialTag = offsets.some((off) =>
            hasOfficialKorgSubChunkInside(bytes, off, Math.min(bytes.length, off + 64))
          );
          if (!anyTargetHasOfficialTag) {
            let tableHits = 0;
            for (let k = 0; k < offsets.length; k++) {
              const segStart = offsets[k];
              const segEnd = k + 1 < offsets.length ? offsets[k + 1] : bytes.length;
              const startAt64 = segStart + 64;
              const payloadStart =
                startAt64 + 128 <= segEnd &&
                analyzeBigEndianPcmRegion(bytes, startAt64, Math.min(2048, segEnd - startAt64)).isValidAudio
                  ? startAt64
                  : findPcmPayloadStart(bytes, segStart, Math.min(segEnd - 128, segStart + 256));
              const payloadLen = Math.max(0, segEnd - payloadStart) & ~1;
              if (payloadLen < 128) continue;
              const check = analyzeBigEndianPcmRegion(bytes, payloadStart, Math.min(payloadLen, 16384));
              if (check.isValidAudio) {
                const meta = readOfficialHeaderMetadata(
                  bytes,
                  segStart,
                  payloadStart,
                  hintNames[k] || `${stem}_#${String(k + 1).padStart(2, '0')}`
                );
                if (
                  recordNonOverlapping({
                    name: meta.name,
                    byteOffset: payloadStart,
                    byteLength: payloadLen,
                    sampleRate: meta.sampleRate,
                    bitDepth: 16,
                    channels: 1,
                    rootKeyMidi: meta.rootKeyMidi,
                    isLittleEndian: check.isLittleEndian,
                  })
                ) {
                  tableHits++;
                }
              }
            }
            if (tableHits >= 2) return found;
          }
        }
      }
    }
  }

  // Pass 1: Locate ALL sequential official Korg headers (`SMP1`, `KORF`, `KORG`, `KMP1`, `PCM1`, etc.)
  interface OfficialHeaderHit {
    tag: string;
    offset: number;
    smdPos: number | null;
    dataPos: number | null;
    namePos: number | null;
    riffEnd: number | null;
  }

  const rawHits: OfficialHeaderHit[] = [];
  let pos = 0;
  while (pos + 16 < bytes.length) {
    const b = bytes[pos];
    if (b !== 0x53 && b !== 0x4b && b !== 0x50 && b !== 0x4f && b !== 0x52) {
      pos++;
      continue;
    }

    if (matchTagAt(bytes, pos, 'RIFF') && matchTagAt(bytes, pos + 8, 'WAVE')) {
      const riffSize = readU32LE(view, pos + 4);
      const riffEnd =
        riffSize >= 36 && pos + 8 + riffSize <= bytes.length
          ? pos + 8 + riffSize
          : null;
      rawHits.push({ tag: 'RIFF', offset: pos, smdPos: null, dataPos: null, namePos: null, riffEnd });
      pos = riffEnd ? Math.max(pos + 4, riffEnd + (riffSize % 2)) : pos + 64;
      continue;
    }

    if (matchTagAt(bytes, pos, 'SMP1') && isLikelyKorgHeaderTagAt(bytes, pos, 'SMP1')) {
      const smpSize = readU32BE(view, pos + 4);
      const validSmpSize = smpSize >= 16 && smpSize <= 4096 && pos + 8 + smpSize <= bytes.length;
      const afterSmp = validSmpSize ? pos + 8 + smpSize + (smpSize % 2) : pos + 32;

      let scanPos = afterSmp;
      let smdPos: number | null = null;
      let dataPos: number | null = null;
      let namePos: number | null = null;

      for (let hops = 0; hops < 8 && scanPos + 8 < bytes.length; hops++) {
        if (matchTagAt(bytes, scanPos, 'NAME')) {
          namePos = scanPos;
        } else if (matchTagAt(bytes, scanPos, 'SMD1')) {
          smdPos = scanPos;
          const smdSize = readU32BE(view, scanPos + 4);
          if (smdSize >= 8 && smdSize <= 64) {
            const afterSmd = scanPos + 8 + smdSize + (smdSize % 2);
            if (matchTagAt(bytes, afterSmd, 'DATA') || matchTagAt(bytes, afterSmd, 'SDAT')) {
              dataPos = afterSmd;
            }
          }
          break;
        } else if (matchTagAt(bytes, scanPos, 'DATA') || matchTagAt(bytes, scanPos, 'SDAT')) {
          dataPos = scanPos;
          break;
        }

        const subTag = readAscii(bytes, scanPos, 4);
        const sz = readU32BE(view, scanPos + 4);
        if (/^[A-Z0-9]{4}$/.test(subTag) && sz >= 4 && sz <= 4096 && scanPos + 8 + sz <= bytes.length) {
          scanPos = scanPos + 8 + sz + (sz % 2);
        } else {
          break;
        }
      }

      if (smdPos === null && dataPos === null) {
        const searchMax = Math.min(bytes.length - 12, afterSmp + 256);
        for (let s = Math.max(pos + 12, afterSmp - 8); s <= searchMax; s++) {
          if (namePos === null && matchTagAt(bytes, s, 'NAME')) {
            namePos = s;
          } else if (matchTagAt(bytes, s, 'SMD1')) {
            smdPos = s;
            const smdSize = readU32BE(view, s + 4);
            if (smdSize >= 8 && smdSize <= 64) {
              const afterSmd = s + 8 + smdSize + (smdSize % 2);
              if (matchTagAt(bytes, afterSmd, 'DATA') || matchTagAt(bytes, afterSmd, 'SDAT')) {
                dataPos = afterSmd;
              }
            }
            break;
          } else if (matchTagAt(bytes, s, 'DATA') || matchTagAt(bytes, s, 'SDAT')) {
            dataPos = s;
            break;
          }
        }
      }

      rawHits.push({ tag: 'SMP1', offset: pos, smdPos, dataPos, namePos, riffEnd: null });
      if (dataPos !== null) {
        const dSize = readU32BE(view, dataPos + 4);
        if (dSize >= 128 && dataPos + 8 + dSize <= bytes.length) {
          pos = dataPos + 8 + dSize + (dSize % 2);
        } else {
          pos = Math.max(pos + 64, dataPos + 16);
        }
      } else {
        pos = smdPos !== null ? Math.max(pos + 64, smdPos + 20) : pos < 128 ? pos + 8 : pos + 64;
      }
      continue;
    }

    const tag4 = readAscii(bytes, pos, 4);
    if (
      STRICT_OFFICIAL_KORG_CONTAINER_TAGS.has(tag4) &&
      isLikelyKorgHeaderTagAt(bytes, pos, tag4)
    ) {
      rawHits.push({ tag: tag4, offset: pos, smdPos: null, dataPos: null, namePos: null, riffEnd: null });
      pos += pos < 128 ? 8 : 64;
      continue;
    }

    pos++;
  }

  if (rawHits.length === 0) return [];

  // Collapse outer container wrappers (e.g., `KORF` file header at 0x00 followed immediately by `SMP1`/`KORF` at < 192 bytes)
  const sampleHits: OfficialHeaderHit[] = [];
  let containerFallbackHint: string | null = null;
  for (let i = 0; i < rawHits.length; i++) {
    const cur = rawHits[i];
    const next = i + 1 < rawHits.length ? rawHits[i + 1] : null;
    if (next && next.offset - cur.offset < 192) {
      const meta = readOfficialHeaderMetadata(bytes, cur.offset, next.offset, '');
      if (meta.name && isCleanSampleLabel(meta.name)) {
        containerFallbackHint = meta.name;
      }
      continue;
    }
    sampleHits.push(cur);
  }

  // Pass 2: Extract each sample strictly bounded from its own header (+64B or SMD1/DATA) up to the NEXT header
  for (let i = 0; i < sampleHits.length; i++) {
    const h = sampleHits[i];
    const nextHeaderOffset = i + 1 < sampleHits.length ? sampleHits[i + 1].offset : bytes.length;
    if (nextHeaderOffset - h.offset < 160) continue;

    // 1) RIFF/WAVE
    if (h.tag === 'RIFF') {
      const riffEnd = Math.min(nextHeaderOffset, h.riffEnd ?? nextHeaderOffset);
      const fmtOff = findTagOffset(bytes, 'fmt ', h.offset + 12, Math.min(riffEnd, h.offset + 128));
      const dataOff = findTagOffset(bytes, 'data', h.offset + 12, Math.min(riffEnd, h.offset + 512));
      if (fmtOff > 0 && dataOff > 0 && dataOff + 8 < riffEnd) {
        const srcRate = readU32LE(view, fmtOff + 12) || 44100;
        const srcChannels = view.getUint16(fmtOff + 10, true) === 2 ? 2 : 1;
        const srcBits = view.getUint16(fmtOff + 22, true);
        const rawDataLen = readU32LE(view, dataOff + 4);
        const dataLen = Math.min(rawDataLen, riffEnd - (dataOff + 8)) & ~1;
        if ((srcBits === 8 || srcBits === 16) && dataLen >= 128) {
          const check = analyzeBigEndianPcmRegion(bytes, dataOff + 8, Math.min(dataLen, 16384));
          if (check.isValidAudio || srcBits === 8) {
            const smplOff = findTagOffset(bytes, 'smpl', h.offset + 12, Math.min(riffEnd, dataOff));
            let rootMidi: number | null = null;
            if (smplOff > 0 && smplOff + 24 <= riffEnd) {
              const unity = readU32LE(view, smplOff + 20);
              if (unity >= 21 && unity <= 108) rootMidi = unity;
            }
            const nameHint = hintNames[found.length] || hintNames[0] || `${stem}_#${found.length + 1}`;
            recordNonOverlapping({
              name: nameHint,
              byteOffset: dataOff + 8,
              byteLength: dataLen,
              sampleRate: VALID_KORG_SAMPLE_RATES.has(srcRate) ? srcRate : 44100,
              bitDepth: srcBits === 8 ? 8 : 16,
              channels: srcChannels,
              rootKeyMidi: rootMidi ?? parseExplicitNoteFromLabel(nameHint)?.midi ?? null,
              isLittleEndian: srcBits === 16,
            });
          }
        }
      }
      continue;
    }

    // 2A) SMP1 + explicit DATA/SDAT chunk (Standard Korg Pa / Triton / Kronos .KSF: SMP1 -> [SNO1] -> [NAME] -> SMD1 -> DATA)
    if (h.tag === 'SMP1' && h.dataPos !== null && h.dataPos + 8 < nextHeaderOffset) {
      const dataPos = h.dataPos;
      const pcmStart = dataPos + 8;
      const declaredDataLen = readU32BE(view, dataPos + 4);
      const maxAvailable = Math.max(0, nextHeaderOffset - pcmStart) & ~1;
      const byteLen =
        declaredDataLen >= 128 && declaredDataLen <= maxAvailable
          ? declaredDataLen & ~1
          : maxAvailable;

      if (byteLen >= 128) {
        const smpNameCandidate = readAscii(bytes, h.offset + 8, 16);
        const nameChunkCandidate = h.namePos !== null ? readAscii(bytes, h.namePos + 8, 24) : '';
        const resolvedName = isCleanSampleLabel(nameChunkCandidate)
          ? nameChunkCandidate
          : isCleanSampleLabel(smpNameCandidate)
          ? smpNameCandidate
          : hintNames[found.length] ||
            containerFallbackHint ||
            `SAMPLE_${String(found.length + 1).padStart(2, '0')}`;

        const rawRate = h.smdPos !== null ? readU32BE(view, h.smdPos + 8) : 44100;
        const sampleRate = VALID_KORG_SAMPLE_RATES.has(rawRate) ? rawRate : 44100;
        const rootKeyMidi = parseExplicitNoteFromLabel(resolvedName)?.midi ?? null;
        const check = analyzeBigEndianPcmRegion(bytes, pcmStart, Math.min(byteLen, 16384));

        if (check.isValidAudio) {
          recordNonOverlapping({
            name: resolvedName,
            byteOffset: pcmStart,
            byteLength: byteLen,
            sampleRate,
            bitDepth: 16,
            channels: 1,
            rootKeyMidi,
            isLittleEndian: check.isLittleEndian,
          });
          continue;
        }
      }
    }

    // 2B) SMP1 + SMD1 without separate DATA chunk (Kronos / Triton inline SMD1)
    if (h.tag === 'SMP1' && h.smdPos !== null && h.smdPos + 20 < nextHeaderOffset) {
      const smdPos = h.smdPos;
      const smdSize = readU32BE(view, smdPos + 4);
      const hasExactIffSmdSize =
        smdSize >= 24 &&
        smdPos + 8 + smdSize <= nextHeaderOffset &&
        (smdSize & 0xffff) !== 0x0100;
      const chunkEnd = hasExactIffSmdSize ? smdPos + 8 + smdSize : nextHeaderOffset;

      const nameCandidate = readAscii(bytes, h.offset + 8, 16);
      const hdrRate = readU32BE(view, smdPos + 8);
      const isPaSmdLayout =
        (bytes[smdPos + 14] === 1 || bytes[smdPos + 14] === 2) &&
        (bytes[smdPos + 15] === 8 || bytes[smdPos + 15] === 16);
      const hdrBits = isPaSmdLayout ? bytes[smdPos + 15] : bytes[smdPos + 13];
      const hdrChannels = bytes[smdPos + 14];
      const hdrReservedKey = isPaSmdLayout ? 0 : bytes[smdPos + 15];
      const hdrSamples = readU32BE(view, smdPos + 16);

      const resolvedName = isCleanSampleLabel(nameCandidate)
        ? nameCandidate
        : hintNames[found.length] ||
          containerFallbackHint ||
          `SAMPLE_${String(found.length + 1).padStart(2, '0')}`;
      const labelNote = parseExplicitNoteFromLabel(resolvedName)?.midi ?? null;
      const smdKey = hdrReservedKey >= 21 && hdrReservedKey <= 108 ? hdrReservedKey : null;
      const rootKeyMidi = smdKey ?? labelNote;

      const maxAvailable = Math.max(0, chunkEnd - (smdPos + 20));
      const isExactSmd1Header =
        matchTagAt(bytes, smdPos, 'SMD1') &&
        VALID_KORG_SAMPLE_RATES.has(hdrRate) &&
        (hdrBits === 8 || hdrBits === 16) &&
        (hdrChannels === 1 || hdrChannels === 2) &&
        hdrSamples >= 48 &&
        maxAvailable >= 128;

      if (isExactSmd1Header) {
        const declaredDataBytes = hdrSamples * (hdrBits / 8) * hdrChannels;
        const byteLen = Math.min(declaredDataBytes, maxAvailable) & ~1;
        if (byteLen >= 128) {
          recordNonOverlapping({
            name: resolvedName,
            byteOffset: smdPos + 20,
            byteLength: byteLen,
            sampleRate: hdrRate,
            bitDepth: hdrBits as 8 | 16,
            channels: hdrChannels as 1 | 2,
            rootKeyMidi,
          });
          continue;
        }
      }
    }

    // 3) Sequential SMP1 / KORF / KMP1 / PCM1 / KSF1 / KSD1 / KSD2 / OC31 / OC32 blocks:
    // NEVER use KORF's version word (0x00050100 = 320.3 KB!) as byte length, and NEVER start before any SMD1/DATA header!
    let chunkEnd = nextHeaderOffset;
    if (h.tag !== 'KORF' && h.tag !== 'KORG' && h.tag !== 'SMP1' && h.tag !== 'KMP1') {
      const szBE = readU32BE(view, h.offset + 4);
      const szLE = readU32LE(view, h.offset + 4);
      const candSize =
        szBE >= 128 && h.offset + 8 + szBE <= nextHeaderOffset && (szBE & 0xffff) !== 0x0100
          ? szBE
          : szLE >= 128 && h.offset + 8 + szLE <= nextHeaderOffset && (szLE & 0xffff) !== 0x0100
          ? szLE
          : 0;
      if (
        candSize >= 128 &&
        (Math.abs(h.offset + 8 + candSize - nextHeaderOffset) <= 16 ||
          i === sampleHits.length - 1)
      ) {
        chunkEnd = h.offset + 8 + candSize;
      }
    }

    // Ensure payloadStart NEVER includes NAME / SNO1 / SMD1 / DATA header bytes
    const headerScanLimit = Math.min(chunkEnd - 128, h.offset + 512);
    let minPayloadOffset = h.offset + 64;
    const embeddedDataPos =
      findTagOffset(bytes, 'DATA', h.offset + 8, headerScanLimit) >= 0
        ? findTagOffset(bytes, 'DATA', h.offset + 8, headerScanLimit)
        : findTagOffset(bytes, 'SDAT', h.offset + 8, headerScanLimit);
    if (embeddedDataPos >= 0) {
      minPayloadOffset = Math.max(minPayloadOffset, embeddedDataPos + 8);
    } else {
      const embeddedSmdPos = findTagOffset(bytes, 'SMD1', h.offset + 8, headerScanLimit);
      if (embeddedSmdPos >= 0) {
        const smdSz = readU32BE(view, embeddedSmdPos + 4);
        const smdEnd = smdSz >= 8 && smdSz <= 64 ? embeddedSmdPos + 8 + smdSz : embeddedSmdPos + 20;
        minPayloadOffset = Math.max(minPayloadOffset, smdEnd);
      }
    }

    if (minPayloadOffset + 128 > chunkEnd) continue;

    const checkAtMin = analyzeBigEndianPcmRegion(
      bytes,
      minPayloadOffset,
      Math.min(2048, chunkEnd - minPayloadOffset)
    );
    const payloadStart = checkAtMin.isValidAudio
      ? minPayloadOffset
      : findPcmPayloadStart(bytes, minPayloadOffset, Math.min(chunkEnd - 128, minPayloadOffset + 256));

    const payloadLen = Math.max(0, chunkEnd - payloadStart) & ~1;
    if (payloadLen < 128) continue;

    const check = analyzeBigEndianPcmRegion(bytes, payloadStart, Math.min(payloadLen, 16384));
    if (!check.isValidAudio) continue;

    const fallbackName =
      hintNames[found.length] ||
      (sampleHits.length === 1 && containerFallbackHint ? containerFallbackHint : '') ||
      `SAMPLE_${String(found.length + 1).padStart(2, '0')}`;
    const meta = readOfficialHeaderMetadata(bytes, h.offset, payloadStart, fallbackName);

    recordNonOverlapping({
      name: meta.name,
      byteOffset: payloadStart,
      byteLength: payloadLen,
      sampleRate: meta.sampleRate,
      bitDepth: 16,
      channels: 1,
      rootKeyMidi: meta.rootKeyMidi,
      isLittleEndian: check.isLittleEndian,
    });
  }

  return found;
}

/**
 * Extracts all real audio samples strictly from official Korg binary chunks
 * (`KORF` / `SMP1` / `KMP1` / `SMD1`) or `.KMP` Start/End offset tables, and converts
 * each into a compliant 16-bit Little-Endian Mono 44100 Hz .WAV file.
 */
export async function extractRealSamplesFromPcmEntry(
  entry: KorgSetFileEntry,
  hintNames: string[] = [],
  sourceSet?: LoadedKorgSet | null
): Promise<KorgPcmExtractionResult> {
  const isPaPcmBank = entry.ext.toUpperCase() === 'PCM' || entry.folder === 'PCM';

  if (isPaPcmBank && sourceSet) {
    const kmpEntries = sourceSet.files.filter(
      (f) => f.ext.toUpperCase() === 'KMP' || f.folder === 'MULTISMP'
    );
    if (kmpEntries.length > 0) {
      const subsetSet: LoadedKorgSet = {
        ...sourceSet,
        files: [
          ...kmpEntries,
          ...sourceSet.files.filter((f) => f.ext.toUpperCase() === 'PCG' || f.folder === 'SOUND'),
          entry,
        ],
      };
      const indexedOutcome = await extractAllRealSamplesFromLoadedSet(subsetSet);
      const matchingSamples = indexedOutcome.samples.filter(
        (s) => s.sourceRelativePath === entry.relativePath || s.sourceFileName === entry.fileName
      );
      if (matchingSamples.length > 0) {
        return {
          sourceEntry: entry,
          samples: matchingSamples,
          errorAr: null,
          errorEn: null,
        };
      }
    }
  }

  const { bytes: workingBytes, wasDecompressed } = await tryDecompressZlibPcm(entry.bytes);
  const rawBlocks = scanStrictOfficialKorgBinaryChunks(workingBytes, entry, hintNames);

  if (rawBlocks.length === 0) {
    const isEncryptedOrCompressed = entry.header.isPa4xCompressedOrEncrypted;
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: isEncryptedOrCompressed
        ? `ملف ${entry.fileName} مشفّر أو مضغوط بتشفير KCRYPT/KCP1 مغلق ولا يحتوي كتل Korg رسمية غير مشفرة.`
        : isPaPcmBank
        ? `لم يتم العثور على ترويسات Korg ثنائية رسمية (KORF / SMP1 / KMP1) أو فهرس .KMP غير مشفّر داخل ${entry.fileName}.`
        : `لم يتم العثور على ترويسات Korg ثنائية رسمية (KORF / SMP1 / KMP1 / SMD1) غير مشفرة داخل ${entry.fileName}.`,
      errorEn: isEncryptedOrCompressed
        ? `${entry.fileName} uses proprietary KCRYPT/KCP1 encryption with no unencrypted official Korg chunks.`
        : isPaPcmBank
        ? `No official Korg binary headers (KORF / SMP1 / KMP1) or unencrypted .KMP index found for ${entry.fileName}.`
        : `No unencrypted official Korg binary headers (KORF / SMP1 / KMP1 / SMD1) detected inside ${entry.fileName}.`,
    };
  }

  const samples: ExtractedKorgAudioSample[] = [];
  for (let idx = 0; idx < rawBlocks.length; idx++) {
    const blk = rawBlocks[idx];
    const rawSlice = workingBytes.subarray(
      blk.byteOffset,
      Math.min(workingBytes.length, blk.byteOffset + blk.byteLength)
    );
    const pcmSlice = blk.isLittleEndian ? swap16BitToBigEndian(rawSlice) : rawSlice;
    const wav = buildWavFromBigEndianPcm(pcmSlice, blk.sampleRate, blk.bitDepth, blk.channels);
    if (wav.peakAmplitude < 24 || wav.sampleCount < 48) continue;

    const noteFromName =
      parseExplicitNoteFromLabel(blk.name) ||
      parseExplicitNoteFromLabel(entry.fileName);
    const rootKeyMidi = blk.rootKeyMidi ?? noteFromName?.midi ?? null;
    const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);
    const hintInst = hintNames[0]?.trim() || null;

    samples.push({
      id: `${entry.relativePath}::smp_${idx}_${blk.byteOffset}`,
      name: blk.name,
      displayTitle: buildDisplayTitleForSample(
        hintInst,
        blk.name,
        entry.fileName,
        rawBlocks.length
      ),
      instrumentName: hintInst,
      multisampleName: null,
      programName: null,
      sampleCategory: classifySampleCategory({
        name: blk.name,
        instrumentName: hintInst,
        sourceFileName: entry.fileName,
        rootKeyMidi,
        durationSeconds: wav.durationSeconds,
      }),
      rootKeyMidi,
      rootKeyLabel,
      sourceFileName: entry.fileName,
      sourceRelativePath: entry.relativePath,
      sourceSampleRate: blk.sampleRate,
      targetSampleRate: 44100,
      bitDepth: 16,
      channels: 1,
      byteOffset: blk.byteOffset,
      rawPcmByteLength: pcmSlice.byteLength,
      sampleCount: wav.sampleCount,
      durationSeconds: wav.durationSeconds,
      sizeKb: wav.wavBytes.byteLength / 1024,
      peakAmplitude: wav.peakAmplitude,
      wasDecompressed,
      wavBytes: wav.wavBytes,
      wavBlob: wav.wavBlob,
      suggestedFileName: sanitizeWavFileName(
        rawBlocks.length === 1 ? blk.name : `${blk.name}_${idx + 1}`
      ),
    });
  }

  if (samples.length === 0) {
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: `البيانات الصوتية داخل ${entry.fileName} صامتة تماماً أو غير قابلة للفك المباشر.`,
      errorEn: `Audio payload inside ${entry.fileName} is completely silent or unreadable.`,
    };
  }

  return {
    sourceEntry: entry,
    samples,
    errorAr: null,
    errorEn: null,
  };
}

interface ParsedKmpZoneInfo {
  sampleRefUpper: string;
  origKeyMidi: number | null;
  topKeyMidi: number | null;
  multisampleLabel?: string | null;
  explicitOffsetStart?: number | null;
  explicitOffsetEnd?: number | null;
  explicitSampleRate?: number | null;
}

interface ParsedKmpDetailed {
  multiSampleName: string | null;
  allMultiSampleNames: string[];
  referencedSampleNames: string[];
  zones: ParsedKmpZoneInfo[];
}

function isReasonableKeyPair(origCandidate: number, topCandidate: number): boolean {
  const o = origCandidate & 0x7f;
  const t = topCandidate & 0x7f;
  return o >= 21 && o <= 108 && t >= o && t <= 115 && t - o <= 72;
}

/**
 * Parses a Korg Kronos / Triton / Pa .KMP file to extract:
 * 1) Authentic MultiSample title (from MSP1 / KMP1 / header)
 * 2) Referenced .KSF / .PCM filenames and embedded sample tokens
 * 3) Original / Root Key (MIDI note 0..127 -> e.g. C4, A3, D4) from RLP1 keyzones
 */
function parseKmpDetailed(bytes: Uint8Array, fileName: string): ParsedKmpDetailed {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let multiSampleName: string | null = null;
  const zones: ParsedKmpZoneInfo[] = [];
  const refs = new Set<string>();

  // 1. Scan MSP1 + RLP1 IFF chunks (Kronos / Triton / OASYS .KMP format)
  let pos = 0;
  let expectedZones = 0;
  while (pos + 8 < bytes.length) {
    if (matchTagAt(bytes, pos, 'MSP1')) {
      const mspSize = readU32BE(view, pos + 4);
      const nameCandidate = readAscii(bytes, pos + 8, 16);
      if (!multiSampleName && isCleanSampleLabel(nameCandidate)) {
        multiSampleName = nameCandidate;
      }
      if (mspSize >= 18 && pos + 8 + mspSize <= bytes.length) {
        const countCandidate = bytes[pos + 8 + 17];
        if (countCandidate >= 1 && countCandidate <= 128) {
          expectedZones = countCandidate;
        }
        pos += 8 + mspSize + (mspSize % 2);
        continue;
      }
    }

    if (matchTagAt(bytes, pos, 'RLP1')) {
      const rlpSize = readU32BE(view, pos + 4);
      if (rlpSize >= 16 && pos + 8 + rlpSize <= bytes.length) {
        const rlpStart = pos + 8;
        const zoneSizesToTry: number[] = [];
        if (
          expectedZones > 0 &&
          rlpSize >= expectedZones * 14 &&
          rlpSize % expectedZones === 0
        ) {
          zoneSizesToTry.push(rlpSize / expectedZones);
        } else {
          for (const stdSize of [18, 20, 22, 24, 28, 32]) {
            if (rlpSize % stdSize === 0) zoneSizesToTry.push(stdSize);
          }
        }

        let parsedFromFixedRecords = false;
        for (const recSize of zoneSizesToTry) {
          if (recSize < 16 || recSize > 64) continue;
          const numRecs = Math.floor(rlpSize / recSize);
          const tempZones: ParsedKmpZoneInfo[] = [];

          for (let z = 0; z < numRecs; z++) {
            const recStart = rlpStart + z * recSize;
            const b0 = bytes[recStart];
            const b1 = bytes[recStart + 1];
            const nameAt6 = readAscii(bytes, recStart + 6, recSize - 6);
            const nameAt4 = readAscii(bytes, recStart + 4, recSize - 4);
            const nameAt0 = readAscii(bytes, recStart, Math.min(24, recSize - 4));

            let sampleToken = '';
            let origKeyMidi: number | null = null;
            let topKeyMidi: number | null = null;

            if (/\.(KSF|PCM)$/i.test(nameAt6) || isCleanSampleLabel(nameAt6)) {
              sampleToken = nameAt6;
              if (isReasonableKeyPair(b0, b1)) {
                origKeyMidi = b0 & 0x7f;
                topKeyMidi = b1 & 0x7f;
              } else if (isReasonableKeyPair(bytes[recStart + 2], bytes[recStart + 3])) {
                origKeyMidi = bytes[recStart + 2] & 0x7f;
                topKeyMidi = bytes[recStart + 3] & 0x7f;
              }
            } else if (/\.(KSF|PCM)$/i.test(nameAt4) || isCleanSampleLabel(nameAt4)) {
              sampleToken = nameAt4;
              if (isReasonableKeyPair(b0, b1)) {
                origKeyMidi = b0 & 0x7f;
                topKeyMidi = b1 & 0x7f;
              }
            } else if (/\.(KSF|PCM)$/i.test(nameAt0) || isCleanSampleLabel(nameAt0)) {
              sampleToken = nameAt0;
              for (let k = recStart + 12; k + 1 < recStart + recSize; k++) {
                if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
                  origKeyMidi = bytes[k] & 0x7f;
                  topKeyMidi = bytes[k + 1] & 0x7f;
                  break;
                }
              }
            }

            if (sampleToken && !/^SKIPPED$/i.test(sampleToken)) {
              const upper = sampleToken.trim().toUpperCase();
              refs.add(upper);
              refs.add(stripExtension(upper));
              tempZones.push({
                sampleRefUpper: upper,
                origKeyMidi,
                topKeyMidi,
              });
            }
          }

          if (tempZones.length > 0) {
            zones.push(...tempZones);
            parsedFromFixedRecords = true;
            break;
          }
        }

        if (parsedFromFixedRecords) {
          pos += 8 + rlpSize + (rlpSize % 2);
          continue;
        }
      }
    }

    if (matchTagAt(bytes, pos, 'KMP1')) {
      const candidate = readAscii(bytes, pos + 8, 24);
      if (!multiSampleName && isCleanSampleLabel(candidate)) {
        multiSampleName = candidate;
      }
    }

    pos++;
  }

  // Fallback header scan for MultiSample name (e.g. Korg Pa KORF .KMP)
  if (!multiSampleName) {
    for (let off = 8; off < Math.min(bytes.length - 4, 256); off++) {
      const b = bytes[off];
      const prev = bytes[off - 1];
      if (b >= 0x41 && b <= 0x7a && (prev === 0x00 || prev < 0x20 || off === 16 || off === 32)) {
        const candidate = readAscii(bytes, off, 24);
        if (isCleanSampleLabel(candidate) && !/\.(KSF|PCM|KMP)$/i.test(candidate)) {
          multiSampleName = candidate;
          break;
        }
      }
    }
  }
  if (!multiSampleName) {
    const stem = stripExtension(fileName).trim();
    if (isCleanSampleLabel(stem)) multiSampleName = stem;
  }

  // 2. General ASCII .KSF / .PCM / Korg Pa RAM.KMP Multisample + sample token scan (O(N) via Set dedup)
  const allMultiSampleNames: string[] = [];
  const seenMultiNames = new Set<string>();
  const seenZoneKeys = new Set<string>();
  if (multiSampleName) {
    allMultiSampleNames.push(multiSampleName);
    seenMultiNames.add(multiSampleName);
  }

  const maxBytes = Math.min(bytes.length, 1024 * 1024);
  let i = 0;
  let activePaMultisample = multiSampleName || '';

  while (i < maxBytes) {
    if (bytes[i] >= 0x20 && bytes[i] <= 0x7e) {
      let j = i;
      while (j < maxBytes && j - i < 40 && bytes[j] >= 0x20 && bytes[j] <= 0x7e) {
        j++;
      }
      const chunk = readAscii(bytes, i, j - i);
      const extMatch = chunk.match(/[A-Za-z0-9_ .-]+\.(KSF|PCM|KMP)/gi);
      if (extMatch) {
        for (const m of extMatch) {
          const cleanUpper = m.trim().toUpperCase();
          refs.add(cleanUpper);
          refs.add(stripExtension(cleanUpper));

          let detectedOrig: number | null = null;
          let detectedTop: number | null = null;
          let detectedStart: number | null = null;
          let detectedEnd: number | null = null;
          let detectedRate: number | null = null;

          for (let k = Math.max(0, i - 16); k <= Math.min(maxBytes - 2, j + 48); k++) {
            if (detectedOrig === null && isReasonableKeyPair(bytes[k], bytes[k + 1])) {
              detectedOrig = bytes[k] & 0x7f;
              detectedTop = bytes[k + 1] & 0x7f;
            }
          }
          for (let mOff = Math.max(0, i - 24); mOff + 8 <= Math.min(maxBytes, j + 48); mOff += 2) {
            const u32a = readU32BE(view, mOff);
            const u32b = readU32BE(view, mOff + 4);
            if (VALID_KORG_SAMPLE_RATES.has(u32a)) detectedRate = u32a;
            if (
              detectedStart === null &&
              u32a >= 32 &&
              u32b > u32a + 256 &&
              u32b < 64 * 1024 * 1024 &&
              (u32a & 1) === 0 &&
              (u32b & 1) === 0 &&
              !VALID_KORG_SAMPLE_RATES.has(u32a) &&
              !VALID_KORG_SAMPLE_RATES.has(u32b)
            ) {
              detectedStart = u32a;
              detectedEnd = u32b;
            }
          }

          const zoneKey = `${cleanUpper}::${detectedStart ?? 'null'}`;
          if (!seenZoneKeys.has(zoneKey)) {
            seenZoneKeys.add(zoneKey);
            zones.push({
              sampleRefUpper: cleanUpper,
              origKeyMidi: detectedOrig,
              topKeyMidi: detectedTop,
              multisampleLabel: activePaMultisample || multiSampleName,
              explicitOffsetStart: detectedStart,
              explicitOffsetEnd: detectedEnd,
              explicitSampleRate: detectedRate,
            });
          }
        }
      } else if (isCleanSampleLabel(chunk)) {
        const cleanUpper = chunk.toUpperCase();
        refs.add(cleanUpper);
        if (!seenMultiNames.has(chunk) && chunk.length >= 3 && allMultiSampleNames.length < 512) {
          seenMultiNames.add(chunk);
          allMultiSampleNames.push(chunk);
        }
        if (chunk !== multiSampleName) {
          activePaMultisample = chunk;
        }
        const zoneKey = `${cleanUpper}::label`;
        if (!seenZoneKeys.has(zoneKey)) {
          let detectedOrig: number | null = null;
          let detectedTop: number | null = null;
          for (let k = Math.max(0, i - 8); k <= i - 2; k++) {
            if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
              detectedOrig = bytes[k] & 0x7f;
              detectedTop = bytes[k + 1] & 0x7f;
              break;
            }
          }
          if (detectedOrig === null) {
            for (let k = j + 1; k < Math.min(maxBytes - 1, j + 16); k++) {
              if (isReasonableKeyPair(bytes[k], bytes[k + 1])) {
                detectedOrig = bytes[k] & 0x7f;
                detectedTop = bytes[k + 1] & 0x7f;
                break;
              }
            }
          }
          if (detectedOrig !== null || allMultiSampleNames.length <= 256) {
            seenZoneKeys.add(zoneKey);
            zones.push({
              sampleRefUpper: cleanUpper,
              origKeyMidi: detectedOrig,
              topKeyMidi: detectedTop,
              multisampleLabel: activePaMultisample || multiSampleName,
            });
          }
        }
      }
      i = j + 1;
      continue;
    }
    i++;
  }

  return {
    multiSampleName,
    allMultiSampleNames,
    referencedSampleNames: Array.from(refs),
    zones,
  };
}

/**
 * Parses a Kronos .KSC text script to extract referenced .KMP / .KSF entries.
 */
function parseKscScriptEntries(bytes: Uint8Array): string[] {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const text = decoder.decode(bytes);
  const refs: string[] = [];
  const lines = text.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const matches = trimmed.match(/[A-Za-z0-9_./\\ -]+\.(KMP|KSF|PCM)/gi);
    if (matches) {
      for (const m of matches) {
        const clean = m.replace(/\\/g, '/').split('/').pop()?.trim();
        if (clean) refs.push(clean.toUpperCase());
      }
    }
  }
  return refs;
}

/**
 * Resolves and extracts real .WAV samples for a MULTISMP/*.KMP or .KSF entry.
 */
export async function extractSamplesForKmpEntry(
  entry: KorgSetFileEntry,
  sourceSet: LoadedKorgSet | null
): Promise<KorgPcmExtractionResult> {
  if (entry.ext === 'PCM' || entry.ext === 'KSF') {
    return extractRealSamplesFromPcmEntry(entry);
  }
  if (!sourceSet) {
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: 'يرجى فتح مجلد السيت الكامل (.SET أو ملفات .KSF/.PCM) لقراءة عينات الصوت.',
      errorEn: 'Load the accompanying .KSF or .PCM files to extract real audio samples.',
    };
  }

  const { pcmFiles } = resolveDependenciesFromSourceSet(sourceSet, [entry]);
  const parsedKmp = parseKmpDetailed(entry.bytes, entry.fileName);
  const refSet = new Set(parsedKmp.referencedSampleNames);
  const zoneByKey = new Map<string, ParsedKmpZoneInfo>();
  for (const z of parsedKmp.zones) {
    zoneByKey.set(z.sampleRefUpper, z);
    zoneByKey.set(stripExtension(z.sampleRefUpper), z);
  }

  const directKsfOrPcm = sourceSet.files.filter((f) => {
    if (f.ext !== 'KSF' && f.ext !== 'PCM' && f.folder !== 'PCM') return false;
    const upperName = f.fileName.toUpperCase();
    const upperBase = stripExtension(f.fileName).toUpperCase();
    return refSet.has(upperName) || refSet.has(upperBase);
  });

  const candidateAudioFiles =
    directKsfOrPcm.length > 0
      ? directKsfOrPcm
      : pcmFiles.length > 0
      ? pcmFiles
      : sourceSet.files.filter((f) => f.ext === 'KSF' || f.ext === 'PCM' || f.folder === 'PCM');

  if (candidateAudioFiles.length === 0) {
    return {
      sourceEntry: entry,
      samples: [],
      errorAr: `ملف ${entry.fileName} هو خريطة مفاتيح (KMP) ولا توجد ملفات .KSF أو .PCM صوتية مرفقة معه.`,
      errorEn: `${entry.fileName} is a keymap (KMP) and no .KSF or .PCM sample data files were loaded with it.`,
    };
  }

  const hintStem = parsedKmp.multiSampleName || stripExtension(entry.fileName);
  const allSamples: ExtractedKorgAudioSample[] = [];
  let lastErrorAr: string | null = null;
  let lastErrorEn: string | null = null;

  // If this KMP indexes .PCM banks (Korg Pa), extract strictly via KMP Start/End index
  const kmpScopedSet: LoadedKorgSet = {
    ...sourceSet,
    files: [
      entry,
      ...candidateAudioFiles,
      ...sourceSet.files.filter((f) => f.ext.toUpperCase() === 'PCG' || f.folder === 'SOUND'),
    ],
  };
  const indexedBatch = await extractAllRealSamplesFromLoadedSet(kmpScopedSet);
  if (indexedBatch.samples.length > 0) {
    return {
      sourceEntry: entry,
      samples: indexedBatch.samples,
      errorAr: null,
      errorEn: null,
    };
  }

  for (const audioFile of candidateAudioFiles.filter((f) => f.ext.toUpperCase() === 'KSF').slice(0, 12)) {
    const res = await extractRealSamplesFromPcmEntry(audioFile, [hintStem], sourceSet);
    if (res.samples.length > 0) {
      for (const s of res.samples) {
        const z =
          zoneByKey.get(s.sourceFileName.toUpperCase()) ||
          zoneByKey.get(stripExtension(s.sourceFileName).toUpperCase()) ||
          zoneByKey.get(s.name.toUpperCase());
        const finalRootMidi = z?.origKeyMidi ?? s.rootKeyMidi;
        const finalRootLabel = midiNoteToNoteName(finalRootMidi);
        const inst = parsedKmp.multiSampleName || s.instrumentName || hintStem;
        const displayTitle = buildDisplayTitleForSample(
          inst,
          s.name,
          s.sourceFileName,
          res.samples.length
        );
        allSamples.push({
          ...s,
          multisampleName: parsedKmp.multiSampleName || s.multisampleName,
          instrumentName: inst,
          rootKeyMidi: finalRootMidi,
          rootKeyLabel: finalRootLabel,
          displayTitle,
          suggestedFileName: sanitizeWavFileName(
            finalRootLabel
              ? `${inst}_${finalRootLabel}_${stripExtension(s.sourceFileName)}`
              : `${inst}_${stripExtension(s.sourceFileName)}`
          ),
        });
      }
    } else {
      lastErrorAr = res.errorAr;
      lastErrorEn = res.errorEn;
    }
  }

  // Also check if the .KMP file itself embeds official Korg audio chunks (e.g. KORF / SMP1 / SMD1)
  if (allSamples.length === 0) {
    const directKmpAudio = await extractRealSamplesFromPcmEntry(entry, [hintStem], sourceSet);
    if (directKmpAudio.samples.length > 0) {
      allSamples.push(...directKmpAudio.samples);
    }
  }

  return {
    sourceEntry: entry,
    samples: allSamples,
    errorAr: allSamples.length > 0 ? null : lastErrorAr,
    errorEn: allSamples.length > 0 ? null : lastErrorEn,
  };
}

/**
 * Extracts all real audio samples across a LoadedKorgSet (supporting Kronos .KSC/.KSF/.KMP/.PCG
 * and Korg Pa .PCM/.KMP/.PCG/.ZIP containers), linking real Instrument / Program / Multisample names
 * and Root Keys (e.g. C4, A3, D4) onto each extracted WAV sample.
 */
export async function extractAllRealSamplesFromLoadedSet(
  loaded: LoadedKorgSet
): Promise<BatchExtractorOutcome> {
  const kscEntries = loaded.files.filter((f) => f.ext === 'KSC');
  const kmpEntries = loaded.files.filter((f) => f.ext === 'KMP');
  const pcgEntries = loaded.files.filter(
    (f) => f.ext === 'PCG' || f.folder === 'SOUND'
  );
  const audioEntries = loaded.files.filter(
    (f) => f.ext === 'KSF' || f.ext === 'PCM' || f.folder === 'PCM'
  );

  // 1. Parse .KSC script load order + .KMP Multisample names & Root Keys (RLP1 / KMP1)
  interface KmpAudioMeta {
    kmpPath: string;
    multisampleName: string;
    rootKeyMidi: number | null;
  }

  const kmpMetaByAudioKey = new Map<string, KmpAudioMeta>();
  const kmpNameByPath = new Map<string, string>();
  const orderedRefFiles: string[] = [];
  const ramKmpSampleHints: string[] = [];
  const ramKmpExplicitOffsetsByPcmUpper = new Map<
    string,
    Array<{ name: string; rootKeyMidi: number | null; start: number; end: number; sampleRate: number }>
  >();

  for (const ksc of kscEntries) {
    orderedRefFiles.push(...parseKscScriptEntries(ksc.bytes));
  }

  for (const kmp of kmpEntries) {
    const parsed = parseKmpDetailed(kmp.bytes, kmp.fileName);
    const label = parsed.multiSampleName || stripExtension(kmp.fileName);
    kmpNameByPath.set(kmp.relativePath, label);

    for (const msName of parsed.allMultiSampleNames) {
      if (!ramKmpSampleHints.includes(msName)) ramKmpSampleHints.push(msName);
    }

    for (const z of parsed.zones) {
      const zoneLabel = z.multisampleLabel || label;
      const existing = kmpMetaByAudioKey.get(z.sampleRefUpper);
      const nextMeta: KmpAudioMeta = {
        kmpPath: kmp.relativePath,
        multisampleName: existing?.multisampleName || zoneLabel,
        rootKeyMidi: existing?.rootKeyMidi ?? z.origKeyMidi,
      };
      kmpMetaByAudioKey.set(z.sampleRefUpper, nextMeta);
      const stem = stripExtension(z.sampleRefUpper);
      if (!kmpMetaByAudioKey.has(stem) || (kmpMetaByAudioKey.get(stem)?.rootKeyMidi == null && nextMeta.rootKeyMidi != null)) {
        kmpMetaByAudioKey.set(stem, nextMeta);
      }

      if (
        z.explicitOffsetStart != null &&
        z.explicitOffsetEnd != null &&
        z.explicitOffsetEnd > z.explicitOffsetStart + 256 &&
        z.sampleRefUpper.endsWith('.PCM')
      ) {
        const list = ramKmpExplicitOffsetsByPcmUpper.get(z.sampleRefUpper) || [];
        list.push({
          name: zoneLabel || stripExtension(z.sampleRefUpper),
          rootKeyMidi: z.origKeyMidi,
          start: z.explicitOffsetStart,
          end: z.explicitOffsetEnd,
          sampleRate: z.explicitSampleRate || 44100,
        });
        ramKmpExplicitOffsetsByPcmUpper.set(z.sampleRefUpper, list);
      }
    }

    for (const refName of parsed.referencedSampleNames) {
      if (!kmpMetaByAudioKey.has(refName)) {
        kmpMetaByAudioKey.set(refName, {
          kmpPath: kmp.relativePath,
          multisampleName: label,
          rootKeyMidi: null,
        });
      }
      const stem = stripExtension(refName);
      if (!kmpMetaByAudioKey.has(stem)) {
        kmpMetaByAudioKey.set(stem, {
          kmpPath: kmp.relativePath,
          multisampleName: label,
          rootKeyMidi: null,
        });
      }
    }
  }

  // 2. Parse .PCG Program / Instrument names & map them to linked KMPs and PCM/KSF files
  const programByPcmPath = new Map<string, string>();
  const programByKmpPath = new Map<string, string>();
  const programByToken = new Map<string, string>();
  const allPcgProgramNames: string[] = [];

  for (const pcg of pcgEntries) {
    try {
      const inspection = inspectIndividualSoundsInBinaryFile(pcg, loaded);
      for (const snd of inspection.sounds) {
        const cleanProg = snd.name.trim();
        if (!cleanProg || NOISE_SAMPLE_NAMES.has(cleanProg.toUpperCase())) continue;
        if (!allPcgProgramNames.includes(cleanProg)) allPcgProgramNames.push(cleanProg);

        for (const kmpPath of snd.linkedKmpPaths) {
          if (!programByKmpPath.has(kmpPath)) {
            programByKmpPath.set(kmpPath, cleanProg);
          }
          const kmpLabel = kmpNameByPath.get(kmpPath);
          if (kmpLabel && !programByToken.has(kmpLabel.toUpperCase())) {
            programByToken.set(kmpLabel.toUpperCase(), cleanProg);
          }
        }
        for (const pcmPath of snd.linkedPcmPaths) {
          if (!programByPcmPath.has(pcmPath)) {
            programByPcmPath.set(pcmPath, cleanProg);
          }
        }
        programByToken.set(cleanProg.toUpperCase(), cleanProg);
      }
    } catch {
      // Ignore malformed PCG headers cleanly
    }
  }

  if (audioEntries.length === 0) {
    const hasOnlyMetadata = kscEntries.length > 0 || kmpEntries.length > 0 || pcgEntries.length > 0;
    return {
      sourceLabel: loaded.setName,
      filesScanned: loaded.files.length,
      samples: [],
      skippedEncryptedFiles: [],
      errorAr: hasOnlyMetadata
        ? 'الملفات المختارة (.KSC / .KMP / .PCG) تحتوي أسماء وخرائط الأصوات فقط بدون ملفات الصوت الخام (.KSF أو .PCM). يرجى إضافة مجلد عينات .KSF أو .PCM معها.'
        : 'لم يتم العثور على ملفات عينات صوتية (.KSF أو .PCM) في الملفات المختارة.',
      errorEn: hasOnlyMetadata
        ? 'The selected .KSC / .KMP / .PCG files contain keymaps/metadata only without raw .KSF or .PCM audio data. Include the accompanying .KSF or .PCM files.'
        : 'No .KSF or .PCM audio sample files were found in the selection.',
    };
  }

  // Build numeric + filename lookup for Korg Pa PCM files (e.g. 01.PCM -> #1, 02.PCM -> #2)
  const pcmEntries = audioEntries.filter((f) => f.ext.toUpperCase() === 'PCM' || f.folder === 'PCM');
  const pcmByNumber = new Map<number, KorgSetFileEntry>();
  const pcmByUpperName = new Map<string, KorgSetFileEntry>();
  let maxPcmFileBytes = 0;

  for (let pIdx = 0; pIdx < pcmEntries.length; pIdx++) {
    const pe = pcmEntries[pIdx];
    pcmByUpperName.set(pe.fileName.toUpperCase(), pe);
    if (pe.bytes.length > maxPcmFileBytes) maxPcmFileBytes = pe.bytes.length;
    const numMatch = pe.fileName.match(/(\d+)/);
    if (numMatch) {
      const parsedNum = parseInt(numMatch[1], 10);
      if (!pcmByNumber.has(parsedNum)) pcmByNumber.set(parsedNum, pe);
    }
  }

  interface KmpIndexedPcmSlice {
    pcmEntry: KorgSetFileEntry;
    name: string;
    multisampleName: string | null;
    rootKeyMidi: number | null;
    startOffset: number;
    endOffset: number;
    sampleRate: number;
  }

  // Parse authentic Korg Pa .KMP index records (Sample Name + PCM File # + Start Offset + End Offset + Root Key)
  // NEVER fall back to blind scanning inside 01.PCM / 02.PCM!
  const kmpIndexedSlicesByPcmPath = new Map<string, KmpIndexedPcmSlice[]>();
  const seenIndexedKey = new Set<string>();

  if (pcmEntries.length > 0 && kmpEntries.length > 0) {
    for (const kmp of kmpEntries) {
      const parsed = parseKmpDetailed(kmp.bytes, kmp.fileName);
      const fallbackMs =
        parsed.multiSampleName && !/^RAM$/i.test(parsed.multiSampleName)
          ? parsed.multiSampleName
          : null;

      // 1) Explicit .PCM zones discovered in parseKmpDetailed
      for (const z of parsed.zones) {
        if (
          z.explicitOffsetStart != null &&
          z.explicitOffsetEnd != null &&
          z.explicitOffsetEnd > z.explicitOffsetStart + 256 &&
          z.sampleRefUpper.endsWith('.PCM')
        ) {
          const targetPcm = pcmByUpperName.get(z.sampleRefUpper);
          if (!targetPcm || z.explicitOffsetEnd > targetPcm.bytes.length) continue;
          const key = `${targetPcm.relativePath}::${z.explicitOffsetStart}::${z.explicitOffsetEnd}`;
          if (seenIndexedKey.has(key)) continue;
          seenIndexedKey.add(key);

          const cleanLabel =
            z.multisampleLabel && !/^RAM$/i.test(z.multisampleLabel)
              ? z.multisampleLabel
              : fallbackMs || stripExtension(z.sampleRefUpper);
          const arr = kmpIndexedSlicesByPcmPath.get(targetPcm.relativePath) || [];
          arr.push({
            pcmEntry: targetPcm,
            name: cleanLabel,
            multisampleName: cleanLabel,
            rootKeyMidi: z.origKeyMidi,
            startOffset: z.explicitOffsetStart,
            endOffset: z.explicitOffsetEnd,
            sampleRate: z.explicitSampleRate || 44100,
          });
          kmpIndexedSlicesByPcmPath.set(targetPcm.relativePath, arr);
        }
      }

      // 2) Structured Korg Pa RAM.KMP binary index table scan (sample name + PCM file index + Start/End Offsets)
      const kBytes = kmp.bytes;
      const kView = new DataView(kBytes.buffer, kBytes.byteOffset, kBytes.byteLength);
      const scanLimit = Math.min(kBytes.length, 2 * 1024 * 1024);
      let activeMsName: string | null = fallbackMs;
      let cursor = 8;

      while (cursor + 32 < scanLimit) {
        const b = kBytes[cursor];
        const prev = kBytes[cursor - 1];
        const isStart = (b >= 0x41 && b <= 0x5a) || (b >= 0x61 && b <= 0x7a) || (b >= 0x30 && b <= 0x39);
        if (isStart && (prev === 0x00 || prev < 0x20 || cursor % 8 === 0)) {
          let endAscii = cursor;
          while (endAscii < scanLimit && endAscii - cursor < 24 && kBytes[endAscii] >= 0x20 && kBytes[endAscii] <= 0x7e) {
            endAscii++;
          }
          const label = readAscii(kBytes, cursor, endAscii - cursor);
          if (label.length >= 2 && isCleanSampleLabel(label) && !/\.(KMP|KSF|PCM|PCG)$/i.test(label)) {
            const nameZoneMatch =
              kmpMetaByAudioKey.get(label.toUpperCase()) ||
              kmpMetaByAudioKey.get(stripExtension(label).toUpperCase());

            // Check binary window after (and slightly before) the sample name for Start/End offsets + PCM File #
            const winStart = Math.max(0, cursor - 16);
            const winEnd = Math.min(scanLimit, endAscii + 72);
            let resolvedSlice: KmpIndexedPcmSlice | null = null;

            for (const littleEndian of [false, true]) {
              if (resolvedSlice) break;
              for (let p = Math.max(winStart, endAscii); p + 8 <= winEnd; p += 2) {
                const rawA = kView.getUint32(p, littleEndian);
                const rawB = kView.getUint32(p + 4, littleEndian);
                if (VALID_KORG_SAMPLE_RATES.has(rawA) || VALID_KORG_SAMPLE_RATES.has(rawB)) continue;
                if ((rawB & 0xffff) === 0x0100 || rawB - rawA === 327936) continue;

                // Candidate Start/End byte offsets (or 16-bit word offsets * 2)
                const offsetPairs: Array<[number, number]> = [];
                if (
                  rawA >= 16 &&
                  rawB > rawA + 1024 &&
                  rawB <= maxPcmFileBytes &&
                  (rawA & 1) === 0 &&
                  (rawB & 1) === 0
                ) {
                  offsetPairs.push([rawA, rawB]);
                }
                if (
                  rawA >= 8 &&
                  rawB > rawA + 512 &&
                  rawB * 2 <= maxPcmFileBytes
                ) {
                  offsetPairs.push([rawA * 2, rawB * 2]);
                }

                for (const [startOff, endOff] of offsetPairs) {
                  // Determine candidate target .PCM file(s) from nearby PCM file number byte/uint16
                  const candPcms: KorgSetFileEntry[] = [];
                  if (pcmEntries.length === 1) {
                    if (endOff <= pcmEntries[0].bytes.length) candPcms.push(pcmEntries[0]);
                  } else {
                    for (let fOff = Math.max(winStart, endAscii); fOff < winEnd; fOff++) {
                      const val = kBytes[fOff];
                      const byExact = pcmByNumber.get(val);
                      if (byExact && endOff <= byExact.bytes.length && !candPcms.includes(byExact)) {
                        candPcms.push(byExact);
                      }
                      const byOneBased = pcmByNumber.get(val + 1);
                      if (
                        !pcmByNumber.has(0) &&
                        byOneBased &&
                        endOff <= byOneBased.bytes.length &&
                        !candPcms.includes(byOneBased)
                      ) {
                        candPcms.push(byOneBased);
                      }
                      if (candPcms.length >= 3) break;
                    }
                  }

                  for (const targetPcm of candPcms) {
                    const segLen = endOff - startOff;
                    if (segLen < 1024 || endOff > targetPcm.bytes.length) continue;
                    const check = analyzeBigEndianPcmRegion(
                      targetPcm.bytes,
                      startOff,
                      Math.min(segLen, 16384)
                    );
                    if (!check.isValidAudio) continue;

                    const sampleRate = detectSampleRateInWindow(kBytes, winStart, winEnd);
                    let rootMidi: number | null =
                      nameZoneMatch?.rootKeyMidi ??
                      parseExplicitNoteFromLabel(label)?.midi ??
                      null;
                    if (rootMidi === null) {
                      for (let rk = Math.max(winStart, endAscii); rk + 1 < winEnd; rk++) {
                        if (isReasonableKeyPair(kBytes[rk], kBytes[rk + 1])) {
                          rootMidi = kBytes[rk] & 0x7f;
                          break;
                        }
                      }
                    }

                    const msName =
                      (nameZoneMatch?.multisampleName && !/^RAM$/i.test(nameZoneMatch.multisampleName)
                        ? nameZoneMatch.multisampleName
                        : null) ||
                      activeMsName ||
                      label;

                    resolvedSlice = {
                      pcmEntry: targetPcm,
                      name: label,
                      multisampleName: msName,
                      rootKeyMidi: rootMidi,
                      startOffset: startOff,
                      endOffset: endOff,
                      sampleRate,
                    };
                    break;
                  }
                  if (resolvedSlice) break;
                }
                if (resolvedSlice) break;
              }
            }

            if (resolvedSlice) {
              const key = `${resolvedSlice.pcmEntry.relativePath}::${resolvedSlice.startOffset}::${resolvedSlice.endOffset}`;
              if (!seenIndexedKey.has(key)) {
                seenIndexedKey.add(key);
                const list = kmpIndexedSlicesByPcmPath.get(resolvedSlice.pcmEntry.relativePath) || [];
                list.push(resolvedSlice);
                kmpIndexedSlicesByPcmPath.set(resolvedSlice.pcmEntry.relativePath, list);
              }
            } else if (label.length >= 3 && !/^RAM$/i.test(label)) {
              activeMsName = label;
            }
            cursor = endAscii + 1;
            continue;
          }
        }
        cursor++;
      }
    }
  }

  const samples: ExtractedKorgAudioSample[] = [];
  const skippedEncryptedFiles: string[] = [];
  const seenIds = new Set<string>();

  for (let fileIdx = 0; fileIdx < audioEntries.length; fileIdx++) {
    if (fileIdx > 0) {
      // Yield to browser UI thread between .PCM/.KSF files so Android/iOS WebView stays responsive
      await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
    }
    const audioFile = audioEntries[fileIdx];
    const isPaPcmBank = audioFile.ext.toUpperCase() === 'PCM' || audioFile.folder === 'PCM';
    const upperName = audioFile.fileName.toUpperCase();
    const upperStem = stripExtension(audioFile.fileName).toUpperCase();
    const kmpMeta = kmpMetaByAudioKey.get(upperName) || kmpMetaByAudioKey.get(upperStem);
    const hintList: string[] = [];
    if (kmpMeta?.multisampleName && !/^RAM$/i.test(kmpMeta.multisampleName)) {
      hintList.push(kmpMeta.multisampleName);
    }
    const directProg = programByPcmPath.get(audioFile.relativePath);
    if (directProg && !hintList.includes(directProg)) hintList.push(directProg);

    // KORG PA .PCM FILES (01.PCM / RAM85.PCM...):
    // 1) Scan sequential official Korg headers (`SMP1` / `KORF` / `KMP1` / `SMD1`) inside `.PCM` FIRST
    //    so real sequential sample boundaries are NEVER overwritten or truncated to a fixed size (e.g. 320.3 KB).
    // 2) Only apply `.KMP` Start/End offset slicing for non-overlapping byte regions when `.PCM` itself does not
    //    delimit multiple headers AND the `.KMP` offsets do not collapse to a bogus constant length.
    if (isPaPcmBank) {
      const { bytes: workingBytes, wasDecompressed } = await tryDecompressZlibPcm(audioFile.bytes);
      const occupiedRanges: Array<{ start: number; end: number }> = [];
      let extractedFromThisPcm = 0;

      const fallbackHints =
        hintList.length > 0
          ? hintList
          : ramKmpSampleHints.length > 0
          ? ramKmpSampleHints
          : allPcgProgramNames;
      const officialBlocks = scanStrictOfficialKorgBinaryChunks(
        workingBytes,
        audioFile,
        fallbackHints
      );

      const rawIndexedSlices = (kmpIndexedSlicesByPcmPath.get(audioFile.relativePath) || [])
        .slice()
        .sort((a, b) => a.startOffset - b.startOffset || b.endOffset - a.endOffset);
      const uniqueIndexedLengths = new Set(
        rawIndexedSlices.map((s) => (s.endOffset - s.startOffset) & ~1)
      );
      const looksLikeConstantBogusKmpSlices =
        rawIndexedSlices.length >= 2 && uniqueIndexedLengths.size <= 1;

      const preferOfficialChunksFirst =
        officialBlocks.length >= 2 ||
        looksLikeConstantBogusKmpSlices ||
        rawIndexedSlices.length === 0;

      if (preferOfficialChunksFirst && officialBlocks.length > 0) {
        for (let bIdx = 0; bIdx < officialBlocks.length; bIdx++) {
          const blk = officialBlocks[bIdx];
          const blkStart = blk.byteOffset;
          const blkEnd = blk.byteOffset + blk.byteLength;
          if (occupiedRanges.some((r) => blkStart < r.end && blkEnd > r.start)) {
            continue;
          }
          const rawSlice = workingBytes.subarray(
            blkStart,
            Math.min(workingBytes.length, blkEnd)
          );
          const pcmSlice = blk.isLittleEndian ? swap16BitToBigEndian(rawSlice) : rawSlice;
          const wav = buildWavFromBigEndianPcm(pcmSlice, blk.sampleRate, blk.bitDepth, blk.channels);
          if (wav.peakAmplitude < 24 || wav.sampleCount < 48) continue;

          occupiedRanges.push({ start: blkStart, end: blkEnd });
          const id = `${audioFile.relativePath}::korf_${bIdx}_${blkStart}`;
          if (seenIds.has(id)) continue;
          seenIds.add(id);

          const blockMeta =
            kmpMetaByAudioKey.get(blk.name.toUpperCase()) ||
            kmpMetaByAudioKey.get(stripExtension(blk.name).toUpperCase()) ||
            (officialBlocks.length === 1 ? kmpMeta : undefined);
          const rawMs = blockMeta?.multisampleName || null;
          const msName = rawMs && !/^RAM$/i.test(rawMs) ? rawMs : null;
          const progFromToken =
            programByToken.get(blk.name.toUpperCase()) ||
            (msName ? programByToken.get(msName.toUpperCase()) : undefined);
          const programName =
            progFromToken || (officialBlocks.length === 1 ? directProg || null : null);
          const instrumentName =
            programName || msName || (officialBlocks.length === 1 ? hintList[0] ?? null : null);
          const rootKeyMidi =
            blk.rootKeyMidi ??
            blockMeta?.rootKeyMidi ??
            parseExplicitNoteFromLabel(blk.name)?.midi ??
            null;
          const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);

          extractedFromThisPcm++;
          samples.push({
            id,
            name: blk.name,
            displayTitle: buildDisplayTitleForSample(
              instrumentName,
              blk.name,
              audioFile.fileName,
              officialBlocks.length
            ),
            instrumentName,
            multisampleName: msName,
            programName,
            sampleCategory: classifySampleCategory({
              name: blk.name,
              instrumentName,
              multisampleName: msName,
              programName,
              sourceFileName: audioFile.fileName,
              rootKeyMidi,
              durationSeconds: wav.durationSeconds,
            }),
            rootKeyMidi,
            rootKeyLabel,
            sourceFileName: audioFile.fileName,
            sourceRelativePath: audioFile.relativePath,
            sourceSampleRate: blk.sampleRate,
            targetSampleRate: 44100,
            bitDepth: 16,
            channels: 1,
            byteOffset: blkStart,
            rawPcmByteLength: pcmSlice.byteLength,
            sampleCount: wav.sampleCount,
            durationSeconds: wav.durationSeconds,
            sizeKb: wav.wavBytes.byteLength / 1024,
            peakAmplitude: wav.peakAmplitude,
            wasDecompressed,
            wavBytes: wav.wavBytes,
            wavBlob: wav.wavBlob,
            suggestedFileName: sanitizeWavFileName(
              rootKeyLabel
                ? `${instrumentName ? `${instrumentName}_` : ''}${blk.name}_${rootKeyLabel}`
                : `${instrumentName ? `${instrumentName}_` : ''}${blk.name}`
            ),
          });
        }
      } else if (rawIndexedSlices.length > 0 && !looksLikeConstantBogusKmpSlices) {
        let prevAcceptedEnd = -1;

        for (let eIdx = 0; eIdx < rawIndexedSlices.length; eIdx++) {
          const slice = rawIndexedSlices[eIdx];
          if (slice.startOffset < prevAcceptedEnd - 64) {
            continue;
          }
          if (slice.startOffset >= workingBytes.length || slice.endOffset > workingBytes.length) continue;
          const len = (slice.endOffset - slice.startOffset) & ~1;
          if (len < 256) continue;

          const check = analyzeBigEndianPcmRegion(workingBytes, slice.startOffset, Math.min(len, 16384));
          if (!check.isValidAudio) continue;

          const rawSlice = workingBytes.subarray(slice.startOffset, slice.startOffset + len);
          const pcmSlice = check.isLittleEndian ? swap16BitToBigEndian(rawSlice) : rawSlice;
          const wav = buildWavFromBigEndianPcm(pcmSlice, slice.sampleRate, 16, 1);
          if (wav.peakAmplitude < 24 || wav.sampleCount < 48) continue;

          prevAcceptedEnd = slice.startOffset + len;
          occupiedRanges.push({ start: slice.startOffset, end: prevAcceptedEnd });
          const id = `${audioFile.relativePath}::kmp_idx_${eIdx}_${slice.startOffset}`;
          if (seenIds.has(id)) continue;
          seenIds.add(id);

          const msName =
            slice.multisampleName && !/^RAM$/i.test(slice.multisampleName)
              ? slice.multisampleName
              : null;
          const progFromToken =
            programByToken.get(slice.name.toUpperCase()) ||
            (msName ? programByToken.get(msName.toUpperCase()) : undefined);
          const programName = directProg || progFromToken || null;
          const instrumentName =
            programName && msName && programName.toUpperCase() !== msName.toUpperCase()
              ? msName.length >= 3 && !/^USER\d+$/i.test(msName)
                ? msName
                : programName
              : programName || msName || slice.name;

          const rootKeyMidi =
            slice.rootKeyMidi ??
            parseExplicitNoteFromLabel(slice.name)?.midi ??
            null;
          const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);

          extractedFromThisPcm++;
          samples.push({
            id,
            name: slice.name,
            displayTitle: buildDisplayTitleForSample(
              instrumentName,
              slice.name,
              audioFile.fileName,
              rawIndexedSlices.length
            ),
            instrumentName,
            multisampleName: msName,
            programName,
            sampleCategory: classifySampleCategory({
              name: slice.name,
              instrumentName,
              multisampleName: msName,
              programName,
              sourceFileName: audioFile.fileName,
              rootKeyMidi,
              durationSeconds: wav.durationSeconds,
            }),
            rootKeyMidi,
            rootKeyLabel,
            sourceFileName: audioFile.fileName,
            sourceRelativePath: audioFile.relativePath,
            sourceSampleRate: slice.sampleRate,
            targetSampleRate: 44100,
            bitDepth: 16,
            channels: 1,
            byteOffset: slice.startOffset,
            rawPcmByteLength: len,
            sampleCount: wav.sampleCount,
            durationSeconds: wav.durationSeconds,
            sizeKb: wav.wavBytes.byteLength / 1024,
            peakAmplitude: wav.peakAmplitude,
            wasDecompressed,
            wavBytes: wav.wavBytes,
            wavBlob: wav.wavBlob,
            suggestedFileName: sanitizeWavFileName(
              rootKeyLabel
                ? `${instrumentName}_${slice.name}_${rootKeyLabel}`
                : `${instrumentName}_${slice.name}`
            ),
          });
        }
      }

      if (extractedFromThisPcm === 0) {
        skippedEncryptedFiles.push(audioFile.fileName);
      }
      continue;
    }

    // Standalone .KSF (Kronos / Triton individual single-sample files) via strict SMP1/SMD1/KORF/KMP1
    const fallbackHints =
      hintList.length > 0
        ? hintList
        : ramKmpSampleHints.length > 0
        ? ramKmpSampleHints
        : allPcgProgramNames;
    const res = await extractRealSamplesFromPcmEntry(audioFile, fallbackHints, loaded);
    if (res.samples.length > 0) {
      const sameFileCount = res.samples.length;
      for (const s of res.samples) {
        if (seenIds.has(s.id)) continue;
        seenIds.add(s.id);

        const sampleMeta =
          kmpMeta ||
          kmpMetaByAudioKey.get(s.name.toUpperCase()) ||
          kmpMetaByAudioKey.get(stripExtension(s.name).toUpperCase());

        const rawMultisample = sampleMeta?.multisampleName || s.multisampleName || null;
        const multisampleName = rawMultisample && !/^RAM$/i.test(rawMultisample) ? rawMultisample : null;
        const progFromKmp = sampleMeta?.kmpPath ? programByKmpPath.get(sampleMeta.kmpPath) : undefined;
        const progFromToken =
          programByToken.get(s.name.toUpperCase()) ||
          (multisampleName ? programByToken.get(multisampleName.toUpperCase()) : undefined);
        const programName = directProg || progFromKmp || progFromToken || null;

        const instrumentName =
          programName && multisampleName && programName.toUpperCase() !== multisampleName.toUpperCase()
            ? multisampleName.length >= 3 && !/^USER\d+$/i.test(multisampleName)
              ? multisampleName
              : programName
            : programName || multisampleName || (s.instrumentName && !/^RAM$/i.test(s.instrumentName) ? s.instrumentName : null);

        const rootKeyMidi =
          sampleMeta?.rootKeyMidi ??
          s.rootKeyMidi ??
          parseExplicitNoteFromLabel(s.name)?.midi ??
          parseExplicitNoteFromLabel(audioFile.fileName)?.midi ??
          null;
        const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);

        const displayTitle = buildDisplayTitleForSample(
          instrumentName,
          s.name,
          s.sourceFileName,
          sameFileCount
        );

        const wavBase = instrumentName
          ? rootKeyLabel
            ? `${instrumentName}_${rootKeyLabel}_${stripExtension(s.sourceFileName)}`
            : `${instrumentName}_${stripExtension(s.sourceFileName)}`
          : rootKeyLabel
          ? `${s.name}_${rootKeyLabel}`
          : s.name;

        samples.push({
          ...s,
          instrumentName,
          multisampleName,
          programName,
          sampleCategory: classifySampleCategory({
            name: s.name,
            instrumentName,
            multisampleName,
            programName,
            sourceFileName: s.sourceFileName,
            rootKeyMidi,
            durationSeconds: s.durationSeconds,
          }),
          rootKeyMidi,
          rootKeyLabel,
          displayTitle,
          suggestedFileName: sanitizeWavFileName(
            sameFileCount > 1 && instrumentName
              ? `${instrumentName}_${s.name}${rootKeyLabel ? `_${rootKeyLabel}` : ''}`
              : wavBase
          ),
        });
      }
    } else {
      skippedEncryptedFiles.push(audioFile.fileName);
    }
  }

  // Also inspect .KMP files directly in case a .KMP file embeds official Korg KORF/SMP1/SMD1 chunks
  for (const kmp of kmpEntries) {
    const directKmpRes = await extractRealSamplesFromPcmEntry(
      kmp,
      [kmpNameByPath.get(kmp.relativePath) || stripExtension(kmp.fileName)],
      loaded
    );
    for (const s of directKmpRes.samples) {
      if (seenIds.has(s.id)) continue;
      seenIds.add(s.id);
      samples.push(s);
    }
  }

  // Prioritize order if a .KSC script was included
  if (orderedRefFiles.length > 0 && samples.length > 1) {
    const rankMap = new Map<string, number>();
    orderedRefFiles.forEach((name, idx) => {
      if (!rankMap.has(name)) rankMap.set(name, idx);
    });
    samples.sort((a, b) => {
      const ra = rankMap.get(a.sourceFileName.toUpperCase()) ?? 99999;
      const rb = rankMap.get(b.sourceFileName.toUpperCase()) ?? 99999;
      return ra - rb;
    });
  }

  return {
    sourceLabel: loaded.setName,
    filesScanned: loaded.files.length,
    samples,
    skippedEncryptedFiles,
    errorAr:
      samples.length === 0
        ? skippedEncryptedFiles.length > 0
          ? `لم يتم العثور على ترويسات Korg ثنائية رسمية (KORF / SMP1 / KMP1) غير مشفّرة في: ${skippedEncryptedFiles.slice(0, 4).join('، ')}`
          : 'لم يتم العثور على كتل Korg ثنائية رسمية (KORF / SMP1 / KMP1 / SMD1) داخل الملفات المختارة.'
        : null,
    errorEn:
      samples.length === 0
        ? skippedEncryptedFiles.length > 0
          ? `No unencrypted official Korg binary chunks (KORF / SMP1 / KMP1) found in: ${skippedEncryptedFiles.slice(0, 4).join(', ')}.`
          : 'No official Korg binary chunks (KORF / SMP1 / KMP1 / SMD1) detected in the selected files.'
        : null,
  };
}

/**
 * Reads any combination of Kronos (.ksc, .ksf, .kmp) and Korg Pa (.pcm, .kmp, .pcg, .zip)
 * directly from a browser FileList and extracts all real WAV audio samples.
 */
export async function extractAllRealSamplesFromFileList(
  fileList: FileList
): Promise<BatchExtractorOutcome> {
  const arr = Array.from(fileList);
  if (arr.length === 0) {
    return {
      sourceLabel: 'EMPTY',
      filesScanned: 0,
      samples: [],
      skippedEncryptedFiles: [],
      errorAr: 'لم يتم اختيار أي ملف.',
      errorEn: 'No files selected.',
    };
  }

  // Support multi-file selection that may include a .zip alongside individual files
  if (arr.length === 1 && /\.zip$/i.test(arr[0].name)) {
    const loaded = await readSetFromZip(arr[0]);
    return extractAllRealSamplesFromLoadedSet(loaded);
  }

  const allEntries: KorgSetFileEntry[] = [];
  for (const file of arr) {
    if (isHiddenOsMetadataPath(file.name)) continue;
    if (/\.zip$/i.test(file.name)) {
      const zip = await JSZip.loadAsync(file);
      const promises: Promise<void>[] = [];
      zip.forEach((relPath, obj) => {
        if (obj.dir || isHiddenOsMetadataPath(relPath)) return;
        promises.push(
          obj.async('uint8array').then((bytes) => {
            const fname = relPath.split('/').pop() || relPath;
            const ext = fname.includes('.') ? fname.split('.').pop()!.toUpperCase() : '';
            const folder =
              ext === 'PCM' ? 'PCM' : ext === 'KMP' || ext === 'KSF' ? 'MULTISMP' : ext === 'PCG' ? 'SOUND' : 'OTHER';
            allEntries.push({
              id: `${relPath}::${bytes.byteLength}`,
              folder,
              relativePath: relPath,
              fileName: fname,
              ext,
              sizeBytes: bytes.byteLength,
              bytes,
              contentHash: `${bytes.byteLength}`,
              header: inspectKorgFileHeader(bytes, fname, folder),
              sourceSetName: file.name,
            });
          })
        );
      });
      await Promise.all(promises);
    }
  }

  if (allEntries.length > 0) {
    const nonZipFiles = arr.filter((f) => !/\.zip$/i.test(f.name));
    if (nonZipFiles.length > 0) {
      for (const file of nonZipFiles) {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const ext = file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : '';
        const folder =
          ext === 'PCM' ? 'PCM' : ext === 'KMP' || ext === 'KSF' ? 'MULTISMP' : ext === 'PCG' ? 'SOUND' : 'OTHER';
        allEntries.push({
          id: `${file.name}::${bytes.byteLength}`,
          folder,
          relativePath: file.name,
          fileName: file.name,
          ext,
          sizeBytes: bytes.byteLength,
          bytes,
          contentHash: `${bytes.byteLength}`,
          header: inspectKorgFileHeader(bytes, file.name, folder),
          sourceSetName: file.name,
        });
      }
    }
    const loaded: LoadedKorgSet = {
      setName: arr[0].name,
      sourceType: 'folder',
      loadedAt: Date.now(),
      ignoredHiddenCount: 0,
      files: allEntries,
      totalBytes: allEntries.reduce((acc, e) => acc + e.sizeBytes, 0),
    };
    return extractAllRealSamplesFromLoadedSet(loaded);
  }

  const loaded = await readSetFromFileList(fileList);
  return extractAllRealSamplesFromLoadedSet(loaded);
}

export async function extractBestSampleForIndividualSound(
  sound: IndividualSoundEntry,
  sourceSet: LoadedKorgSet | null
): Promise<{
  sample: ExtractedKorgAudioSample | null;
  allLinkedSamples: ExtractedKorgAudioSample[];
  errorAr: string | null;
  errorEn: string | null;
}> {
  if (!sourceSet) {
    return {
      sample: null,
      allLinkedSamples: [],
      errorAr: 'السيت المصدر غير محمّل.',
      errorEn: 'Source SET is not loaded.',
    };
  }

  const byPath = new Map<string, KorgSetFileEntry>();
  for (const f of sourceSet.files) {
    byPath.set(f.relativePath, f);
  }

  const pcmEntries: KorgSetFileEntry[] = [];
  for (const p of sound.linkedPcmPaths) {
    const found = byPath.get(p);
    if (found) pcmEntries.push(found);
  }

  if (pcmEntries.length === 0 && sound.linkedKmpPaths.length > 0) {
    const kmpEntries = sound.linkedKmpPaths
      .map((p) => byPath.get(p))
      .filter((f): f is KorgSetFileEntry => Boolean(f));
    const { pcmFiles } = resolveDependenciesFromSourceSet(sourceSet, kmpEntries);
    pcmEntries.push(...pcmFiles);
  }

  if (pcmEntries.length === 0) {
    return {
      sample: null,
      allLinkedSamples: [],
      errorAr: `الصوت "${sound.name}" صوت داخلي من ذاكرة الأورج (ROM) ولا يرتبط بعينة PCM خارجية في هذا السيت.`,
      errorEn: `"${sound.name}" uses internal keyboard ROM waveforms and has no linked external .PCM sample in this SET.`,
    };
  }

  const allLinkedSamples: ExtractedKorgAudioSample[] = [];
  let lastErrorAr: string | null = null;
  let lastErrorEn: string | null = null;

  for (const pcm of pcmEntries.slice(0, 6)) {
    const res = await extractRealSamplesFromPcmEntry(pcm, [sound.name], sourceSet);
    if (res.samples.length > 0) {
      allLinkedSamples.push(...res.samples);
    } else {
      lastErrorAr = res.errorAr;
      lastErrorEn = res.errorEn;
    }
  }

  if (allLinkedSamples.length === 0) {
    return {
      sample: null,
      allLinkedSamples: [],
      errorAr: lastErrorAr || 'تعذر استخراج عينة WAV صالحة من ملفات PCM المرتبطة.',
      errorEn: lastErrorEn || 'Could not extract a valid WAV sample from linked PCM files.',
    };
  }

  const cleanSoundUpper = sound.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const matched =
    allLinkedSamples.find((s) => {
      const su = s.name.toUpperCase().replace(/[^A-Z0-9]/g, '');
      return (
        su.length >= 3 &&
        cleanSoundUpper.length >= 3 &&
        (su.includes(cleanSoundUpper) || cleanSoundUpper.includes(su))
      );
    }) || allLinkedSamples[0];

  const renamedSample: ExtractedKorgAudioSample = {
    ...matched,
    suggestedFileName: sanitizeWavFileName(sound.name, stripExtension(matched.suggestedFileName)),
  };

  return {
    sample: renamedSample,
    allLinkedSamples,
    errorAr: null,
    errorEn: null,
  };
}

/**
 * Exports a real 16-bit LE Mono 44100 Hz .WAV file.
 * On Android APK (Capacitor.isNativePlatform()), writes directly to Directory.Cache
 * and immediately invokes Share.share so the musician can save to phone/USB OTG.
 */
export async function exportExtractedWavFile(
  sample: ExtractedKorgAudioSample,
  dialogTitle: string = 'Export KORG .WAV Sample'
): Promise<{ fileName: string; nativeShared: boolean }> {
  const fileName = sanitizeWavFileName(sample.suggestedFileName || sample.name);
  const isNative =
    typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

  if (isNative) {
    const base64Data = uint8ArrayToBase64(sample.wavBytes);
    await Filesystem.writeFile({
      path: fileName,
      data: base64Data,
      directory: Directory.Cache,
      recursive: true,
    });

    const { uri } = await Filesystem.getUri({
      path: fileName,
      directory: Directory.Cache,
    });

    await Share.share({
      title: fileName,
      text: `${fileName} (44100 Hz · 16-bit Mono WAV)`,
      url: uri,
      files: [uri],
      dialogTitle,
    });

    return { fileName, nativeShared: true };
  }

  triggerWebBlobDownload(sample.wavBlob, fileName);
  return { fileName, nativeShared: false };
}

export interface BatchSaveWavResult {
  savedCount: number;
  directoryLabel: string;
  folderUri: string;
  nativeSaved: boolean;
  fileNames: string[];
}

/**
 * Saves multiple extracted 16-bit LE Mono 44100 Hz .WAV files directly into the device
 * folder (Documents/Korg_WAV_Export or Download/Korg_WAV_Export on Android/iOS) without
 * opening the external Share dialog, keeping the user inside the app.
 * On desktop/mobile web browsers, downloads a single .wav or bundles multiple files into a .zip.
 */
export async function batchSaveExtractedWavFiles(
  samples: ExtractedKorgAudioSample[],
  onProgress?: (current: number, total: number, fileName: string) => void
): Promise<BatchSaveWavResult> {
  if (samples.length === 0) {
    return {
      savedCount: 0,
      directoryLabel: 'Documents/Korg_WAV_Export',
      folderUri: 'Documents/Korg_WAV_Export',
      nativeSaved: false,
      fileNames: [],
    };
  }

  const usedNames = new Set<string>();
  const prepared = samples.map((sample) => {
    const raw = sanitizeWavFileName(sample.suggestedFileName || sample.name);
    const stem = raw.replace(/\.wav$/i, '');
    let candidate = raw;
    let suffix = 2;
    while (usedNames.has(candidate.toLowerCase())) {
      candidate = `${stem.slice(0, 56)}_${suffix}.wav`;
      suffix++;
    }
    usedNames.add(candidate.toLowerCase());
    return { sample, fileName: candidate };
  });

  const isNative =
    typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

  if (isNative) {
    try {
      await Filesystem.requestPermissions();
    } catch {}

    const candidates: Array<{
      directory: Directory;
      relDir: string;
      label: string;
    }> = [
      {
        directory: Directory.Documents,
        relDir: 'Korg_WAV_Export',
        label: 'Documents/Korg_WAV_Export',
      },
      {
        directory: Directory.ExternalStorage,
        relDir: 'Download/Korg_WAV_Export',
        label: 'Download/Korg_WAV_Export',
      },
      {
        directory: Directory.ExternalStorage,
        relDir: 'Documents/Korg_WAV_Export',
        label: 'Documents/Korg_WAV_Export',
      },
      {
        directory: Directory.External,
        relDir: 'Korg_WAV_Export',
        label: 'Android/data/com.waelchetoui.clavier.oriental/files/Korg_WAV_Export',
      },
    ];

    let chosenTarget = candidates[0];
    let firstWritten = false;
    let lastError: unknown = null;

    for (const cand of candidates) {
      try {
        try {
          await Filesystem.mkdir({
            path: cand.relDir,
            directory: cand.directory,
            recursive: true,
          });
        } catch (mkdirErr) {
          const msg = mkdirErr instanceof Error ? mkdirErr.message : String(mkdirErr || '');
          if (/denied|permission|eacces|eperm/i.test(msg)) {
            throw mkdirErr;
          }
        }

        const first = prepared[0];
        onProgress?.(1, prepared.length, first.fileName);
        await Filesystem.writeFile({
          path: `${cand.relDir}/${first.fileName}`,
          data: uint8ArrayToBase64(first.sample.wavBytes),
          directory: cand.directory,
          recursive: true,
        });
        chosenTarget = cand;
        firstWritten = true;
        break;
      } catch (err) {
        lastError = err;
      }
    }

    if (!firstWritten) {
      throw lastError instanceof Error
        ? lastError
        : new Error('Unable to save WAV files to device Documents or Download folder.');
    }

    for (let i = 1; i < prepared.length; i++) {
      const entry = prepared[i];
      onProgress?.(i + 1, prepared.length, entry.fileName);
      await Filesystem.writeFile({
        path: `${chosenTarget.relDir}/${entry.fileName}`,
        data: uint8ArrayToBase64(entry.sample.wavBytes),
        directory: chosenTarget.directory,
        recursive: true,
      });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }

    let folderUri = chosenTarget.label;
    try {
      const uriRes = await Filesystem.getUri({
        path: chosenTarget.relDir,
        directory: chosenTarget.directory,
      });
      if (uriRes?.uri) folderUri = uriRes.uri;
    } catch {}

    return {
      savedCount: prepared.length,
      directoryLabel: chosenTarget.label,
      folderUri,
      nativeSaved: true,
      fileNames: prepared.map((p) => p.fileName),
    };
  }

  if (prepared.length === 1) {
    onProgress?.(1, 1, prepared[0].fileName);
    triggerWebBlobDownload(prepared[0].sample.wavBlob, prepared[0].fileName);
    return {
      savedCount: 1,
      directoryLabel: 'Downloads',
      folderUri: prepared[0].fileName,
      nativeSaved: false,
      fileNames: [prepared[0].fileName],
    };
  }

  const zip = new JSZip();
  const rootFolder = zip.folder('Korg_WAV_Export');
  for (let i = 0; i < prepared.length; i++) {
    const entry = prepared[i];
    onProgress?.(i + 1, prepared.length, entry.fileName);
    rootFolder?.file(entry.fileName, entry.sample.wavBytes);
    if (i % 10 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  const zipBlob = await zip.generateAsync({ type: 'blob' });
  triggerWebBlobDownload(zipBlob, 'Korg_WAV_Export.zip');

  return {
    savedCount: prepared.length,
    directoryLabel: 'Downloads/Korg_WAV_Export.zip',
    folderUri: 'Korg_WAV_Export.zip',
    nativeSaved: false,
    fileNames: prepared.map((p) => p.fileName),
  };
}

