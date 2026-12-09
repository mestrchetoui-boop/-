import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { ExtractedKorgAudioSample } from './korgPcmWavExtractor';
import { triggerWebBlobDownload, uint8ArrayToBase64 } from './korgSetEngine';

export interface MultisampleZoneMapping {
  index: number;
  ksfFileName: string;
  originalNoteName: string;
  originalKeyMidi: number;
  fromKey: number;
  toKey: number;
  sample: ExtractedKorgAudioSample;
}

export interface FullMultisampleSoundPackage {
  multisampleName: string;
  folderName: string;
  kmpFileName: string;
  zipFileName: string;
  zones: MultisampleZoneMapping[];
  zipBlob: Blob;
  zipUint8: Uint8Array;
}

export interface ExportFullMultisampleResult {
  zipFileName: string;
  folderName: string;
  kmpFileName: string;
  multisampleName: string;
  zoneCount: number;
  directoryLabel: string;
  nativeSaved: boolean;
  shareSheetOpened: boolean;
}

function writeAsciiPadded(
  target: Uint8Array,
  offset: number,
  maxBytes: number,
  text: string
): void {
  target.fill(0, offset, offset + maxBytes);
  const limit = Math.min(maxBytes, text.length);
  for (let i = 0; i < limit; i++) {
    const code = text.charCodeAt(i);
    target[offset + i] = code >= 0x20 && code <= 0x7e ? code : 0x5f;
  }
}

function writeSpacePaddedAscii(
  target: Uint8Array,
  offset: number,
  maxBytes: number,
  text: string
): void {
  target.fill(0x20, offset, offset + maxBytes);
  const limit = Math.min(maxBytes, text.length);
  for (let i = 0; i < limit; i++) {
    const code = text.charCodeAt(i);
    target[offset + i] = code >= 0x20 && code <= 0x7e ? code : 0x20;
  }
}

export function sanitizeKorgAsciiName(
  rawName: string,
  maxLen: number = 16,
  fallback: string = 'SOUND001'
): string {
  const withoutExt = rawName
    .replace(/\.(wav|ksf|kmp|pcm|set|zip|pcg)$/i, '')
    .replace(/\s+—\s+.*$/, '')
    .trim();
  const ascii = withoutExt
    .replace(/[^\x20-\x7e]/g, ' ')
    .replace(/[<>:"/\\|?*]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const base = ascii.length > 0 ? ascii : fallback;
  return base.slice(0, maxLen).trim() || fallback.slice(0, maxLen);
}

export function sanitizeKmpFolderStem(rawName: string, fallback: string = 'SOUND082'): string {
  const withoutExt = rawName
    .replace(/\.(wav|ksf|kmp|pcm|set|zip|pcg)$/i, '')
    .replace(/\s+—\s+.*$/, '')
    .trim();
  const clean = withoutExt
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (clean.length >= 8) {
    return clean.slice(0, 8);
  }
  if (clean.length === 0) {
    return fallback.toUpperCase().replace(/[^A-Z0-9]/g, '').padEnd(8, '0').slice(0, 8);
  }
  const prefix = clean.slice(0, 5).padEnd(5, '0');
  return `${prefix}082`.slice(0, 8);
}

const NOTE_NAMES_SHARP = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiNoteToNoteName(midiNote: number | null | undefined): string | null {
  if (midiNote === null || midiNote === undefined || !Number.isInteger(midiNote)) return null;
  if (midiNote < 0 || midiNote > 127) return null;
  const noteName = NOTE_NAMES_SHARP[midiNote % 12];
  const octave = Math.floor(midiNote / 12) - 1;
  return `${noteName}${octave}`;
}

function parseNoteMidiFallback(text: string): number | null {
  const m = text.match(/(?:^|[^A-Za-z0-9])([A-G])([#b]?)(-1|[0-8])(?:[^A-Za-z0-9]|$)/i);
  if (!m) return null;
  const letter = m[1].toUpperCase();
  const acc = m[2];
  const octave = parseInt(m[3], 10);
  const semitoneMap: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11,
  };
  const base = semitoneMap[letter];
  if (base === undefined) return null;
  let semi = base;
  if (acc === '#') semi += 1;
  else if (acc === 'b') semi -= 1;
  const midi = (octave + 1) * 12 + semi;
  return midi >= 0 && midi <= 127 ? midi : null;
}

function stripLeakedKorgChunkPrefixFromLePcm(pcmLeBytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  const scanLen = Math.min(pcmLeBytes.byteLength, 512);
  if (scanLen < 32) return pcmLeBytes;

  const copySub = (startOffset: number): Uint8Array<ArrayBuffer> => {
    const sub = pcmLeBytes.subarray(startOffset);
    const buf = new ArrayBuffer(sub.byteLength);
    const copy = new Uint8Array(buf);
    copy.set(sub);
    return copy;
  };

  const find4 = (a: number, b: number, c: number, d: number, from: number, to: number): number => {
    const limit = Math.min(to, pcmLeBytes.byteLength) - 4;
    for (let i = from; i <= limit; i++) {
      if (
        pcmLeBytes[i] === a &&
        pcmLeBytes[i + 1] === b &&
        pcmLeBytes[i + 2] === c &&
        pcmLeBytes[i + 3] === d
      ) {
        return i;
      }
    }
    return -1;
  };

  // Case 1: Byte-swapped Big-Endian Korg tags ('SMD1' -> 'MS1D', 'DATA' -> 'ADAT')
  const smdSwapped = find4(0x4d, 0x53, 0x31, 0x44, 0, scanLen); // 'MS1D'
  if (smdSwapped >= 0) {
    const dataSwapped = find4(0x41, 0x44, 0x41, 0x54, smdSwapped + 4, Math.min(scanLen, smdSwapped + 80)); // 'ADAT'
    if (dataSwapped >= 0 && dataSwapped + 8 < pcmLeBytes.byteLength) {
      return copySub((dataSwapped + 8) & ~1);
    }
    if (smdSwapped + 20 < pcmLeBytes.byteLength && smdSwapped < 128) {
      return copySub((smdSwapped + 20) & ~1);
    }
  }

  // Case 2: Unswapped Korg tags ('SMD1' + 'DATA' / 'SDAT')
  const smdDirect = find4(0x53, 0x4d, 0x44, 0x31, 0, scanLen); // 'SMD1'
  if (smdDirect >= 0) {
    const dataDirect = find4(0x44, 0x41, 0x54, 0x41, smdDirect + 4, Math.min(scanLen, smdDirect + 80)); // 'DATA'
    if (dataDirect >= 0 && dataDirect + 8 < pcmLeBytes.byteLength) {
      return copySub((dataDirect + 8) & ~1);
    }
    if (smdDirect + 20 < pcmLeBytes.byteLength && smdDirect < 128) {
      return copySub((smdDirect + 20) & ~1);
    }
  }

  return pcmLeBytes;
}

/**
 * Auto-mastered WAV DSP processing:
 * 1. Cleanly extracts pure PCM from WAV 'data' chunk (stripping any leaked Korg headers & folding stereo to mono).
 * 2. Zero-Crossing Silence Trim: removes initial silent leading frames to eliminate clicks.
 * 3. Peak Normalization: scales samples to reach -0.5 dB peak (amplitude ~30925).
 */
export function autoMasterWavSample(sample: ExtractedKorgAudioSample): {
  masteredWavBytes: Uint8Array;
  masteredBlob: Blob;
  peakAmplitude: number;
  sampleCount: number;
} {
  const wavBytes = sample.wavBytes;
  let pcmLeBytes = new Uint8Array(0);
  let sampleRate = 44100;
  let numChannels = 1;

  if (
    wavBytes.byteLength >= 44 &&
    wavBytes[0] === 0x52 &&
    wavBytes[1] === 0x49 &&
    wavBytes[2] === 0x46 &&
    wavBytes[3] === 0x46 &&
    wavBytes[8] === 0x57 &&
    wavBytes[9] === 0x41 &&
    wavBytes[10] === 0x56 &&
    wavBytes[11] === 0x45
  ) {
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    let pos = 12;
    while (pos + 8 <= wavBytes.byteLength) {
      const id = String.fromCharCode(
        wavBytes[pos],
        wavBytes[pos + 1],
        wavBytes[pos + 2],
        wavBytes[pos + 3]
      );
      const chunkSize = view.getUint32(pos + 4, true);
      const payloadStart = pos + 8;
      if (id === 'fmt ' && payloadStart + 16 <= wavBytes.byteLength) {
        const ch = view.getUint16(payloadStart + 2, true);
        if (ch === 1 || ch === 2) numChannels = ch;
        const sr = view.getUint32(payloadStart + 4, true);
        if (sr >= 8000 && sr <= 96000) sampleRate = sr;
      } else if (id === 'data') {
        const avail = Math.max(0, Math.min(chunkSize, wavBytes.byteLength - payloadStart));
        const sub = wavBytes.subarray(payloadStart, payloadStart + (avail & ~1));
        const buf = new ArrayBuffer(sub.byteLength);
        const copied = new Uint8Array(buf);
        copied.set(sub);
        pcmLeBytes = copied;
        break;
      }
      pos = payloadStart + chunkSize + (chunkSize % 2);
    }
  }

  if (pcmLeBytes.byteLength === 0) {
    const fallbackStart = wavBytes.byteLength > 44 ? 44 : 0;
    const sub = wavBytes.subarray(fallbackStart, wavBytes.byteLength & ~1);
    const buf = new ArrayBuffer(sub.byteLength);
    const copied = new Uint8Array(buf);
    copied.set(sub);
    pcmLeBytes = copied;
  }

  pcmLeBytes = stripLeakedKorgChunkPrefixFromLePcm(pcmLeBytes);

  const frameStride = 2 * numChannels;
  const frameCount = Math.floor(pcmLeBytes.byteLength / frameStride);
  const pcmView = new DataView(pcmLeBytes.buffer, pcmLeBytes.byteOffset, frameCount * frameStride);
  const samples = new Int16Array(frameCount);

  let maxPeak = 0;
  for (let i = 0; i < frameCount; i++) {
    const val =
      numChannels === 2
        ? Math.round((pcmView.getInt16(i * 4, true) + pcmView.getInt16(i * 4 + 2, true)) * 0.5)
        : pcmView.getInt16(i * 2, true);
    const clamped = Math.max(-32768, Math.min(32767, val));
    samples[i] = clamped;
    const abs = clamped < 0 ? -clamped : clamped;
    if (abs > maxPeak) maxPeak = abs;
  }

  // 1. Zero-Crossing Silence Trim (remove initial silence)
  let firstNonSilentIdx = 0;
  const silenceThreshold = 60; // amplitude threshold
  for (let i = 0; i < frameCount - 64; i++) {
    let isSilent = true;
    for (let k = 0; k < 32; k++) {
      const a = samples[i + k];
      if ((a < 0 ? -a : a) > silenceThreshold) {
        isSilent = false;
        break;
      }
    }
    if (!isSilent) {
      while (i > 0 && samples[i] * samples[i - 1] > 0) {
        i--;
      }
      firstNonSilentIdx = Math.max(0, i);
      break;
    }
  }

  const trimmedSamples =
    firstNonSilentIdx > 0 && firstNonSilentIdx < frameCount - 1000
      ? samples.subarray(firstNonSilentIdx)
      : samples;

  const trimmedCount = trimmedSamples.length;

  // 2. Peak Normalization to -0.5 dB (~30925 target peak)
  let currentPeak = 0;
  for (let i = 0; i < trimmedCount; i++) {
    const abs = trimmedSamples[i] < 0 ? -trimmedSamples[i] : trimmedSamples[i];
    if (abs > currentPeak) currentPeak = abs;
  }

  const targetPeak = 30925; // -0.5 dB
  const normFactor = currentPeak > 100 && currentPeak < targetPeak ? targetPeak / currentPeak : 1.0;

  const finalSamples = new Int16Array(trimmedCount);
  let newPeak = 0;
  for (let i = 0; i < trimmedCount; i++) {
    const scaled = Math.round(trimmedSamples[i] * normFactor);
    const clamped = Math.max(-32768, Math.min(32767, scaled));
    finalSamples[i] = clamped;
    const abs = clamped < 0 ? -clamped : clamped;
    if (abs > newPeak) newPeak = abs;
  }

  const dataByteLength = trimmedCount * 2;
  const totalWavBytes = 44 + dataByteLength;
  const wavBuffer = new ArrayBuffer(totalWavBytes);
  const wavView = new DataView(wavBuffer);
  const outWavBytes = new Uint8Array(wavBuffer);

  // RIFF / WAVE header
  outWavBytes[0] = 0x52; outWavBytes[1] = 0x49; outWavBytes[2] = 0x46; outWavBytes[3] = 0x46; // 'RIFF'
  wavView.setUint32(4, 36 + dataByteLength, true);
  outWavBytes[8] = 0x57; outWavBytes[9] = 0x41; outWavBytes[10] = 0x56; outWavBytes[11] = 0x45; // 'WAVE'
  outWavBytes[12] = 0x66; outWavBytes[13] = 0x6d; outWavBytes[14] = 0x74; outWavBytes[15] = 0x20; // 'fmt '
  wavView.setUint32(16, 16, true);
  wavView.setUint16(20, 1, true); // PCM
  wavView.setUint16(22, 1, true); // Mono
  wavView.setUint32(24, sampleRate, true);
  wavView.setUint32(28, sampleRate * 2, true);
  wavView.setUint16(32, 2, true);
  wavView.setUint16(34, 16, true);
  outWavBytes[36] = 0x64; outWavBytes[37] = 0x61; outWavBytes[38] = 0x74; outWavBytes[39] = 0x61; // 'data'
  wavView.setUint32(40, dataByteLength, true);

  for (let i = 0; i < trimmedCount; i++) {
    wavView.setInt16(44 + i * 2, finalSamples[i], true);
  }

  return {
    masteredWavBytes: outWavBytes,
    masteredBlob: new Blob([outWavBytes], { type: 'audio/wav' }),
    peakAmplitude: newPeak,
    sampleCount: trimmedCount,
  };
}

/**
 * Extracts raw 16-bit Little-Endian Mono PCM bytes & sample rate from mastered WAV.
 */
function extractLePcmFromMasteredWav(wavBytes: Uint8Array): {
  pcmLeBytes: Uint8Array;
  sampleRate: number;
} {
  if (wavBytes.byteLength >= 44) {
    const view = new DataView(wavBytes.buffer, wavBytes.byteOffset, wavBytes.byteLength);
    let sampleRate = 44100;
    let pos = 12;
    while (pos + 8 <= wavBytes.byteLength) {
      const id = String.fromCharCode(
        wavBytes[pos],
        wavBytes[pos + 1],
        wavBytes[pos + 2],
        wavBytes[pos + 3]
      );
      const chunkSize = view.getUint32(pos + 4, true);
      const payloadStart = pos + 8;
      if (id === 'fmt ' && payloadStart + 8 <= wavBytes.byteLength) {
        const sr = view.getUint32(payloadStart + 4, true);
        if (sr >= 8000 && sr <= 96000) sampleRate = sr;
      } else if (id === 'data') {
        const avail = Math.max(0, Math.min(chunkSize, wavBytes.byteLength - payloadStart));
        const sub = wavBytes.subarray(payloadStart, payloadStart + (avail & ~1));
        const buf = new ArrayBuffer(sub.byteLength);
        const copied = new Uint8Array(buf);
        copied.set(sub);
        return { pcmLeBytes: stripLeakedKorgChunkPrefixFromLePcm(copied), sampleRate };
      }
      pos = payloadStart + chunkSize + (chunkSize % 2);
    }
  }
  const sub = wavBytes.subarray(44);
  const buf = new ArrayBuffer(sub.byteLength);
  const copied = new Uint8Array(buf);
  copied.set(sub);
  return { pcmLeBytes: stripLeakedKorgChunkPrefixFromLePcm(copied), sampleRate: 44100 };
}

/**
 * Builds .KSF file bytes matching verified Korg hex layout (MS082000.KSF):
 * SMP1 (40B) + SNO1 (12B) + NAME (32B) + SMD1 (20B header + inline 16-bit Signed BE PCM).
 * Exact total size: 104 + sampleCount * 2 bytes.
 */
export function buildKorgKsfFileBytesFromMastered(
  masteredWavBytes: Uint8Array,
  sampleName: string,
  ksfFileName: string,
  sampleNumberIndex: number,
  _rootKeyMidi: number
): Uint8Array {
  const { pcmLeBytes, sampleRate } = extractLePcmFromMasteredWav(masteredWavBytes);
  const sampleCount = Math.floor(pcmLeBytes.byteLength / 2);
  const pcmByteLen = sampleCount * 2;
  const endSampleIdx = sampleCount > 0 ? sampleCount - 1 : 0;

  const smpChunkBytes = 40;  // 'SMP1' (4) + 0x20 (4) + name16 (16) + 16 bytes (start/loop)
  const snoChunkBytes = 12;  // 'SNO1' (4) + 0x04 (4) + sampleIndex (4)
  const nameChunkBytes = 32; // 'NAME' (4) + 0x18 (4) + name24 (24)
  const smdHeaderBytes = 20; // 'SMD1' (4) + (12 + pcmByteLen) (4) + sampleRate (4) + 0x00000110 (4) + sampleCount (4)
  const totalBytes = smpChunkBytes + snoChunkBytes + nameChunkBytes + smdHeaderBytes + pcmByteLen;

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  let offset = 0;

  const stem = ksfFileName.replace(/\.ksf$/i, '');
  const label16 = sanitizeKorgAsciiName(sampleName || stem, 16, stem);
  const label24 = sanitizeKorgAsciiName(sampleName || stem, 24, stem);

  // 1. SMP1 (40 bytes): 'SMP1' + 0x00000020 (32) + 16B space-padded name + start/loop uint32s (16B)
  out[offset++] = 0x53; out[offset++] = 0x4d; out[offset++] = 0x50; out[offset++] = 0x31; // 'SMP1'
  view.setUint32(offset, 0x20, false); offset += 4;                                        // 0x00000020 (32B)
  writeSpacePaddedAscii(out, offset, 16, label16); offset += 16;                           // 16B space-padded (0x20)
  view.setUint32(offset, 0, false); offset += 4;                                           // default bank (0x00) + sampleStart (0)
  view.setUint32(offset, 0, false); offset += 4;                                           // loopStart = 0 BE
  view.setUint32(offset, 0, false); offset += 4;                                           // secondStart = 0 BE
  view.setUint32(offset, endSampleIdx, false); offset += 4;                                // loopEnd = numSamples - 1 BE -> offset === 40

  // 2. SNO1 (12 bytes): 'SNO1' + 0x00000004 + sampleIndex (uint32 BE)
  out[offset++] = 0x53; out[offset++] = 0x4e; out[offset++] = 0x4f; out[offset++] = 0x31; // 'SNO1'
  view.setUint32(offset, 4, false); offset += 4;                                           // 0x00000004
  view.setUint32(offset, sampleNumberIndex >>> 0, false); offset += 4;                     // sampleIndex BE -> offset === 52

  // 3. NAME (32 bytes): 'NAME' + 0x00000018 + 24B space-padded name
  out[offset++] = 0x4e; out[offset++] = 0x41; out[offset++] = 0x4d; out[offset++] = 0x45; // 'NAME'
  view.setUint32(offset, 24, false); offset += 4;                                          // 0x00000018
  writeSpacePaddedAscii(out, offset, 24, label24); offset += 24;                           // 24B space-padded (0x20) -> offset === 84

  // 4. SMD1 (20-byte header + inline 16-bit Signed Big-Endian PCM, no separate DATA chunk)
  out[offset++] = 0x53; out[offset++] = 0x4d; out[offset++] = 0x44; out[offset++] = 0x31; // 'SMD1'
  view.setUint32(offset, 12 + pcmByteLen, false); offset += 4;                             // 12 + numSamples * 2 BE
  view.setUint32(offset, sampleRate || 44100, false); offset += 4;                         // sampleRate BE (e.g. 44100 / 48000)
  out[offset++] = 0x00;                                                                    // attr = 0x00
  out[offset++] = 0x00;                                                                    // comp = 0x00
  out[offset++] = 0x01;                                                                    // channels = 1 (mono)
  out[offset++] = 0x10;                                                                    // bitDepth = 16-bit (0x10)
  view.setUint32(offset, sampleCount, false); offset += 4;                                 // numSamples BE -> offset === 104

  const dstDataStart = offset;
  for (let i = 0; i < pcmByteLen; i += 2) {
    out[dstDataStart + i] = pcmLeBytes[i + 1];
    out[dstDataStart + i + 1] = pcmLeBytes[i];
  }

  return out;
}

export const KORG_MNO_NUMBER = 82; // 0x00000052 -> MS082000.KSF

export function formatKorgKsfFileName(sampleIndex: number, mnoNumber: number = KORG_MNO_NUMBER): string {
  const mnoPart = String(Math.max(0, Math.min(999, Math.trunc(mnoNumber)))).padStart(3, '0');
  const idxPart = String(Math.max(0, Math.min(999, Math.trunc(sampleIndex)))).padStart(3, '0');
  return `MS${mnoPart}${idxPart}.KSF`.toUpperCase();
}

export interface KmpZoneEntry {
  topKey: number;
  originalKey: number;
  ksfFileName: string;
}

/**
 * Builds standard .KMP file bytes matching verified Korg hex layout (VIOLI082.KMP):
 * MSP1 (26B) + MNO1 (12B) + NAME (32B) + RLP1 (8 + numZones*18) + RLP3 (8 + numZones*6) + RLP2 (8 + numZones*4).
 * Exact total size: 94 + numZones * 28 bytes (206 bytes for 4 zones).
 */
export function buildKorgKmpFileBytes(
  multisampleNameRaw: string,
  zones: KmpZoneEntry[]
): Uint8Array {
  const safeZones = zones.slice(0, 128);
  const numZones = safeZones.length;

  const mspChunkBytes = 26;
  const mnoChunkBytes = 12;
  const nameChunkBytes = 32;
  const rlp1PayloadBytes = numZones * 18;
  const rlp3PayloadBytes = numZones * 6;
  const rlp2PayloadBytes = numZones * 4;

  const totalBytes =
    mspChunkBytes +
    mnoChunkBytes +
    nameChunkBytes +
    (8 + rlp1PayloadBytes) +
    (8 + rlp3PayloadBytes) +
    (8 + rlp2PayloadBytes);

  const out = new Uint8Array(totalBytes);
  const view = new DataView(out.buffer);
  let offset = 0;

  const unifiedName8 = sanitizeKmpFolderStem(multisampleNameRaw, 'SOUND082');

  // 1. MSP1 (26 bytes): 'MSP1' + 0x00000012 (18) + 16B space-padded name + numZones (1B) + 0x00 (1B)
  out[offset++] = 0x4d; out[offset++] = 0x53; out[offset++] = 0x50; out[offset++] = 0x31; // Bytes 0..3: 'MSP1'
  view.setUint32(offset, 0x12, false); offset += 4;                                        // Bytes 4..7: 0x00000012 (18)
  writeSpacePaddedAscii(out, offset, 16, unifiedName8); offset += 16;                      // Bytes 8..23: 16B space-padded (0x20)
  out[offset++] = numZones & 0xff;                                                         // Byte 24: numZones (1B)
  out[offset++] = 0x00;                                                                    // Byte 25: 0x00 (1B) -> offset === 26

  // 2. MNO1 (12 bytes): 'MNO1' + 0x00000004 + 0x00000052 (82)
  out[offset++] = 0x4d; out[offset++] = 0x4e; out[offset++] = 0x4f; out[offset++] = 0x31; // Bytes 0..3: 'MNO1'
  view.setUint32(offset, 4, false); offset += 4;                                           // Bytes 4..7: 0x00000004
  view.setUint32(offset, KORG_MNO_NUMBER, false); offset += 4;                             // Bytes 8..11: 0x00000052 -> offset === 38

  // 3. NAME (32 bytes): 'NAME' (4B) + 0x00000018 (24) + 24B space-padded ASCII (0x20)
  out[offset++] = 0x4e; out[offset++] = 0x41; out[offset++] = 0x4d; out[offset++] = 0x45; // 'N','A','M','E' (4B)
  view.setUint32(offset, 24, false); offset += 4;                                          // 0x00000018 (4B)
  writeSpacePaddedAscii(out, offset, 24, unifiedName8); offset += 24;                      // 24B space-padded (0x20) -> offset === 70

  // 4. RLP1 (8 + numZones * 18 bytes)
  out[offset++] = 0x52; out[offset++] = 0x4c; out[offset++] = 0x50; out[offset++] = 0x31; // 'RLP1'
  view.setUint32(offset, rlp1PayloadBytes, false); offset += 4;                            // numZones * 18

  for (let i = 0; i < numZones; i++) {
    const z = safeZones[i];
    const zoneFileName = (z.ksfFileName || formatKorgKsfFileName(i, KORG_MNO_NUMBER)).toUpperCase();
    out[offset++] = Math.max(0, Math.min(127, z.originalKey));  // Byte 0: originalKey (0..127)
    out[offset++] = Math.max(0, Math.min(127, z.topKey));       // Byte 1: topKey (0..127)
    out[offset++] = 0x00;                                       // Byte 2: transpose (0x00)
    out[offset++] = 0x00;                                       // Byte 3: tune (0x00)
    out[offset++] = 0x40;                                       // Byte 4: pan = 64 (0x40)
    out[offset++] = 0x00;                                       // Byte 5: filterCutoff = 0 (0x00)
    writeAsciiPadded(out, offset, 12, zoneFileName); offset += 12; // Bytes 6..17: 12-char uppercase filename (MS082000.KSF)
  }

  // 5. RLP3 (8 + numZones * 6 bytes): zeros
  out[offset++] = 0x52; out[offset++] = 0x4c; out[offset++] = 0x50; out[offset++] = 0x33; // 'RLP3'
  view.setUint32(offset, rlp3PayloadBytes, false); offset += 4;                            // numZones * 6
  out.fill(0, offset, offset + rlp3PayloadBytes); offset += rlp3PayloadBytes;

  // 6. RLP2 (8 + numZones * 4 bytes): zeros
  out[offset++] = 0x52; out[offset++] = 0x4c; out[offset++] = 0x50; out[offset++] = 0x32; // 'RLP2'
  view.setUint32(offset, rlp2PayloadBytes, false); offset += 4;                            // numZones * 4
  out.fill(0, offset, offset + rlp2PayloadBytes); offset += rlp2PayloadBytes;

  return out;
}

export async function exportKorgKmpPackage(
  samples: ExtractedKorgAudioSample[],
  packTitleHint: string,
  onProgress?: (current: number, total: number, label: string) => void,
  dialogTitle: string = 'Save / Share .KMP + .KSF Package'
): Promise<ExportFullMultisampleResult> {
  return exportFullMultisampleSoundPackage(samples, packTitleHint, onProgress, dialogTitle);
}

/**
 * Builds a Multi-Sample Sound Package with Sorted Key-Zones and standard .KMP + .KSF files.
 */
export async function buildFullMultisampleSoundPackage(
  samples: ExtractedKorgAudioSample[],
  packTitleHint: string,
  onProgress?: (current: number, total: number, label: string) => void
): Promise<FullMultisampleSoundPackage> {
  if (samples.length === 0) {
    throw new Error('No audio samples provided for multisample build.');
  }

  const MAX_ZONES = 128;
  const limitedSamples = samples.slice(0, MAX_ZONES);
  const count = limitedSamples.length;

  const firstSample = limitedSamples[0];
  const sampleBaseName = firstSample.name
    ? firstSample.name.replace(/\s*[-_]?\s*[A-G][#b]?(?:-1|[0-8])$/i, '').trim()
    : '';
  const rawTitle =
    firstSample.multisampleName ||
    firstSample.instrumentName ||
    sampleBaseName ||
    packTitleHint ||
    firstSample.name ||
    'SOUND001';

  const unifiedName8 = sanitizeKmpFolderStem(rawTitle, 'SOUND082');
  const folderName = unifiedName8;
  const kmpFileName = `${unifiedName8}.KMP`;
  const zipFileName = `${unifiedName8}_KMP.zip`;

  // 1. Resolve Root Keys and sort ascending from lowest to highest note
  const rawEntries = limitedSamples.map((sample, originalIndex) => {
    let rootMidi =
      sample.rootKeyMidi ??
      parseNoteMidiFallback(sample.name) ??
      parseNoteMidiFallback(sample.displayTitle) ??
      parseNoteMidiFallback(sample.suggestedFileName);

    if (rootMidi === null || rootMidi < 0 || rootMidi > 127) {
      if (count > 1) {
        const span = Math.min(48, (count - 1) * 3);
        rootMidi = Math.round(36 + (originalIndex * span) / Math.max(1, count - 1));
      } else {
        rootMidi = 60; // C4
      }
    }
    return {
      sample,
      rootKeyMidi: Math.max(0, Math.min(127, rootMidi)),
      originalIndex,
    };
  });

  rawEntries.sort((a, b) => {
    if (a.rootKeyMidi !== b.rootKeyMidi) return a.rootKeyMidi - b.rootKeyMidi;
    return a.originalIndex - b.originalIndex;
  });

  // 2. Assign gapless MIDI key zones (From -> To) with last zone topping at 127
  const zones: MultisampleZoneMapping[] = [];
  const kmpZones: KmpZoneEntry[] = [];
  let zoneStart = 0;

  for (let i = 0; i < count; i++) {
    const entry = rawEntries[i];
    const remainingAfter = count - 1 - i;
    const maxAllowedTop = 127 - remainingAfter;
    let computedTop: number;

    if (i === count - 1) {
      computedTop = 127;
    } else {
      const curRoot = entry.rootKeyMidi;
      const nextRoot = rawEntries[i + 1].rootKeyMidi;
      const midpoint = nextRoot > curRoot ? Math.floor((curRoot + nextRoot) / 2) : curRoot;
      const upperBound = nextRoot > curRoot ? Math.min(maxAllowedTop, nextRoot - 1) : maxAllowedTop;
      const minForRoot = Math.max(zoneStart, Math.min(curRoot, upperBound));
      computedTop = Math.max(zoneStart, Math.min(upperBound, Math.max(minForRoot, midpoint)));
    }

    computedTop = Math.max(zoneStart, Math.min(maxAllowedTop, computedTop));
    if (i === count - 1) computedTop = 127;

    const fromKey = zoneStart;
    const toKey = computedTop;
    zoneStart = toKey + 1;

    const ksfFileName = formatKorgKsfFileName(i, KORG_MNO_NUMBER);
    const origNoteName = midiNoteToNoteName(entry.rootKeyMidi) || 'C4';

    zones.push({
      index: i + 1,
      ksfFileName,
      originalNoteName: origNoteName,
      originalKeyMidi: entry.rootKeyMidi,
      fromKey,
      toKey,
      sample: entry.sample,
    });

    kmpZones.push({
      topKey: toKey,
      originalKey: entry.rootKeyMidi,
      ksfFileName,
    });
  }

  // 3. Build ZIP Archive:
  //    - [NAME8].KMP in root
  //    - [NAME8]/ subfolder containing MS001000.KSF, MS001001.KSF...
  const totalSteps = count + 2;
  const zip = new JSZip();
  const ksfSubfolder = zip.folder(folderName);
  if (!ksfSubfolder) throw new Error('Failed initializing ZIP subfolder.');

  const kmpBytes = buildKorgKmpFileBytes(unifiedName8, kmpZones);
  zip.file(kmpFileName, kmpBytes);
  onProgress?.(1, totalSteps, kmpFileName);

  for (let i = 0; i < count; i++) {
    const z = zones[i];
    const mastered = autoMasterWavSample(z.sample);
    const ksfBytes = buildKorgKsfFileBytesFromMastered(
      mastered.masteredWavBytes,
      z.sample.name || `Sample_${i}`,
      z.ksfFileName,
      i,
      z.originalKeyMidi
    );
    ksfSubfolder.file(z.ksfFileName, ksfBytes);

    onProgress?.(i + 2, totalSteps, `${folderName}/${z.ksfFileName}`);
    if (i % 3 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  onProgress?.(totalSteps, totalSteps, zipFileName);
  const zipUint8 = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
    compressionOptions: { level: 5 },
  });
  const zipBlob = new Blob([zipUint8.slice()], { type: 'application/zip' });

  return {
    multisampleName: unifiedName8,
    folderName,
    kmpFileName,
    zipFileName,
    zones,
    zipBlob,
    zipUint8,
  };
}

export async function exportFullMultisampleSoundPackage(
  samples: ExtractedKorgAudioSample[],
  packTitleHint: string,
  onProgress?: (current: number, total: number, label: string) => void,
  dialogTitle: string = 'Save Multisample Package'
): Promise<ExportFullMultisampleResult> {
  const pkg = await buildFullMultisampleSoundPackage(samples, packTitleHint, onProgress);
  const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

  if (isNative) {
    try {
      await Filesystem.requestPermissions();
    } catch {}

    const base64Zip = uint8ArrayToBase64(pkg.zipUint8);
    const targets: Array<{ directory: Directory; relDir: string; label: string }> = [
      {
        directory: Directory.ExternalStorage,
        relDir: `Download/Korg_WAV_Export/${pkg.folderName}`,
        label: `Download/Korg_WAV_Export/${pkg.folderName}/${pkg.zipFileName}`,
      },
      {
        directory: Directory.Documents,
        relDir: `Korg_WAV_Export/${pkg.folderName}`,
        label: `Documents/Korg_WAV_Export/${pkg.folderName}/${pkg.zipFileName}`,
      },
    ];

    let savedLabel = targets[0].label;
    let savedToDevice = false;

    for (const target of targets) {
      try {
        try {
          await Filesystem.mkdir({
            path: target.relDir,
            directory: target.directory,
            recursive: true,
          });
        } catch {}
        await Filesystem.writeFile({
          path: `${target.relDir}/${pkg.zipFileName}`,
          data: base64Zip,
          directory: target.directory,
          recursive: true,
        });
        savedLabel = target.label;
        savedToDevice = true;
        break;
      } catch {}
    }

    let shareOpened = false;
    try {
      await Filesystem.writeFile({
        path: pkg.zipFileName,
        data: base64Zip,
        directory: Directory.Cache,
        recursive: true,
      });
      const { uri } = await Filesystem.getUri({
        path: pkg.zipFileName,
        directory: Directory.Cache,
      });
      await Share.share({
        title: pkg.zipFileName,
        text: `${pkg.multisampleName} (${pkg.zones.length} zones · .KMP + .KSF)`,
        url: uri,
        files: [uri],
        dialogTitle,
      });
      shareOpened = true;
    } catch {}

    if (!savedToDevice && !shareOpened) {
      throw new Error('Unable to save multisample package to device storage.');
    }

    return {
      zipFileName: pkg.zipFileName,
      folderName: pkg.folderName,
      kmpFileName: pkg.kmpFileName,
      multisampleName: pkg.multisampleName,
      zoneCount: pkg.zones.length,
      directoryLabel: savedToDevice ? savedLabel : `Cache/${pkg.zipFileName}`,
      nativeSaved: savedToDevice,
      shareSheetOpened: shareOpened,
    };
  }

  triggerWebBlobDownload(pkg.zipBlob, pkg.zipFileName);
  return {
    zipFileName: pkg.zipFileName,
    folderName: pkg.folderName,
    kmpFileName: pkg.kmpFileName,
    multisampleName: pkg.multisampleName,
    zoneCount: pkg.zones.length,
    directoryLabel: `Downloads/${pkg.zipFileName}`,
    nativeSaved: false,
    shareSheetOpened: false,
  };
}
