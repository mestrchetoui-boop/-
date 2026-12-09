import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { triggerWebBlobDownload, uint8ArrayToBase64 } from './korgSetEngine';
import { sanitizeWavFileName } from './korgPcmWavExtractor';

export const MAX_CUTTER_FILE_BYTES = 25 * 1024 * 1024; // 25 MB limit for non-MP4 audio files during Export
export const MAX_CUTTER_VIDEO_BYTES = 500 * 1024 * 1024; // Up to 500 MB MP4/MOV via instant objectUrl + time-sliced export
export const MAX_EXTRACTED_AUDIO_BYTES = 18 * 1024 * 1024; // 18 MB cap on decoded AAC segment
export const CUTTER_DECODE_TIMEOUT_MS = 15_000; // 15-second hard timeout so export never hangs

export interface OpenedCutterMedia {
  file: File;
  objectUrl: string;
  fileName: string;
  baseName: string;
  durationMs: number;
  sampleRate: number;
  channels: number;
  isVideo: boolean;
  waveformPeaks: Float32Array; // 0..1 normalized envelope for interactive timeline
}

export interface CroppedWavResult {
  wavBytes: Uint8Array;
  wavBlob: Blob;
  sampleCount: number;
  durationSeconds: number;
  sizeKb: number;
  suggestedFileName: string;
}

function stripFileExtension(name: string): string {
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(0, dot) : name;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new Error('DECODE_ABORTED');
  }
}

function yieldToUi(): Promise<void> {
  return new Promise<void>((resolve) => window.setTimeout(resolve, 0));
}

export function isVideoLikeFile(file: File): boolean {
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('video/')) return true;
  return /\.(mp4|mov|m4v|3gp|3g2|webm|mkv|avi)$/i.test(file.name);
}

/**
 * Creates or warms up AudioContext immediately inside a user gesture (tap/click)
 * so iOS Safari / WKWebView & Android WebView do not leave AudioContext suspended.
 */
export function ensureUnlockedAudioContext(existingCtx?: AudioContext | null): AudioContext {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = existingCtx && existingCtx.state !== 'closed' ? existingCtx : new AudioCtx();
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

/**
 * Reads a tiny slice (or Blob) into an ArrayBuffer using FileReader first
 * (reliable on Android Capacitor WebView content:// URIs & iOS WKWebView).
 */
async function readBlobArrayBufferSafely(blob: Blob, signal?: AbortSignal): Promise<ArrayBuffer> {
  throwIfAborted(signal);
  if (typeof FileReader !== 'undefined') {
    try {
      return await new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        const onAbort = () => {
          try {
            reader.abort();
          } catch {
            // Ignore
          }
          reject(new Error('DECODE_ABORTED'));
        };
        if (signal) {
          signal.addEventListener('abort', onAbort, { once: true });
        }
        const cleanup = () => {
          if (signal) signal.removeEventListener('abort', onAbort);
        };
        reader.onload = () => {
          cleanup();
          if (reader.result instanceof ArrayBuffer) {
            resolve(reader.result);
          } else {
            reject(new Error('FileReader returned non-ArrayBuffer result'));
          }
        };
        reader.onerror = () => {
          cleanup();
          reject(reader.error || new Error('FileReader read error'));
        };
        reader.onabort = () => {
          cleanup();
          reject(new Error('DECODE_ABORTED'));
        };
        reader.readAsArrayBuffer(blob);
      });
    } catch (err) {
      if (err instanceof Error && err.message === 'DECODE_ABORTED') throw err;
    }
  }
  throwIfAborted(signal);
  return blob.arrayBuffer();
}

async function readBlobSliceBytes(
  file: File,
  start: number,
  end: number,
  signal?: AbortSignal
): Promise<Uint8Array> {
  const safeStart = Math.max(0, start);
  const safeEnd = Math.min(file.size, Math.max(safeStart, end));
  if (safeEnd <= safeStart) return new Uint8Array(0);
  const buf = await readBlobArrayBufferSafely(file.slice(safeStart, safeEnd), signal);
  return new Uint8Array(buf);
}

// ============================================================================
// Instant <video>/<audio> ObjectURL Loader (Zero Full-File Memory Allocation)
// ============================================================================

function buildImmediateTimelineEnvelope(bucketCount: number = 280): Float32Array {
  const peaks = new Float32Array(bucketCount);
  for (let i = 0; i < bucketCount; i++) {
    const t = i / bucketCount;
    const groove =
      0.34 +
      0.24 * Math.abs(Math.sin(t * Math.PI * 18)) +
      0.16 * Math.abs(Math.cos(t * Math.PI * 43)) +
      0.14 * (i % 8 === 0 ? 1 : i % 4 === 0 ? 0.55 : 0.15);
    peaks[i] = Math.min(0.95, Math.max(0.14, groove));
  }
  return peaks;
}

interface WavFileHeaderInfo {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  dataStart: number;
  dataLength: number;
}

async function inspectWavHeaderFromSlices(file: File): Promise<WavFileHeaderInfo | null> {
  if (file.size < 44) return null;
  const head = await readBlobSliceBytes(file, 0, Math.min(file.size, 4096));
  if (
    head.length < 44 ||
    head[0] !== 0x52 || head[1] !== 0x49 || head[2] !== 0x46 || head[3] !== 0x46 ||
    head[8] !== 0x57 || head[9] !== 0x41 || head[10] !== 0x56 || head[11] !== 0x45
  ) {
    return null;
  }

  const view = new DataView(head.buffer, head.byteOffset, head.byteLength);
  let pos = 12;
  let audioFormat = 1;
  let numChannels = 1;
  let sampleRate = 44100;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataLength = 0;

  while (pos + 8 <= head.length) {
    const c0 = head[pos];
    const c1 = head[pos + 1];
    const c2 = head[pos + 2];
    const c3 = head[pos + 3];
    const chunkSize = view.getUint32(pos + 4, true);
    const payload = pos + 8;

    if (c0 === 0x66 && c1 === 0x6d && c2 === 0x74 && c3 === 0x20 && chunkSize >= 16 && payload + 16 <= head.length) {
      audioFormat = view.getUint16(payload, true);
      numChannels = view.getUint16(payload + 2, true);
      sampleRate = view.getUint32(payload + 4, true);
      bitsPerSample = view.getUint16(payload + 14, true);
    } else if (c0 === 0x64 && c1 === 0x61 && c2 === 0x74 && c3 === 0x61) {
      dataStart = payload;
      dataLength = Math.min(chunkSize, file.size - payload);
      break;
    }

    const step = 8 + chunkSize + (chunkSize % 2);
    if (step <= 8) break;
    pos += step;
  }

  if (
    audioFormat !== 1 ||
    dataStart < 0 ||
    dataLength < 32 ||
    (numChannels !== 1 && numChannels !== 2) ||
    (bitsPerSample !== 8 && bitsPerSample !== 16 && bitsPerSample !== 24) ||
    sampleRate < 8000 ||
    sampleRate > 192000
  ) {
    return null;
  }

  return { sampleRate, numChannels, bitsPerSample, dataStart, dataLength };
}

/**
 * Opens any external audio or video file (MP4, MOV, M4V, 3GP, MP3, WAV, M4A, OGG)
 * INSTANTANEOUSLY via URL.createObjectURL(file) and <video preload="metadata"> without
 * calling file.arrayBuffer() or decodeAudioData() on the full file.
 */
export async function openExternalMediaForCutter(
  file: File,
  signal?: AbortSignal
): Promise<OpenedCutterMedia> {
  throwIfAborted(signal);
  if (file.size === 0) {
    throw new Error('EMPTY_AUDIO_FILE');
  }

  const videoLike = isVideoLikeFile(file);
  if (videoLike && file.size > MAX_CUTTER_VIDEO_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    throw new Error(`VIDEO_TOO_LARGE:${sizeMb}`);
  }

  // Instant fast-path check for standard WAV header (only reads 4 KB!)
  let wavMeta: WavFileHeaderInfo | null = null;
  if (/\.wav$/i.test(file.name) || file.type === 'audio/wav' || file.type === 'audio/x-wav') {
    wavMeta = await inspectWavHeaderFromSlices(file).catch(() => null);
  }
  throwIfAborted(signal);

  const objectUrl = URL.createObjectURL(file);

  try {
    const durationSec = await new Promise<number>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new Error('DECODE_ABORTED'));
        return;
      }

      const media = document.createElement('video');
      media.preload = 'metadata';
      media.playsInline = true;
      media.muted = true;

      let settled = false;
      const cleanup = () => {
        window.clearTimeout(timer);
        if (signal) signal.removeEventListener('abort', onAbort);
        media.onloadedmetadata = null;
        media.ondurationchange = null;
        media.onerror = null;
        try {
          media.pause();
          media.removeAttribute('src');
          media.load();
        } catch {}
      };

      const finish = (dur: number) => {
        if (settled) return;
        if (!Number.isFinite(dur) || dur <= 0) return;
        settled = true;
        cleanup();
        resolve(dur);
      };

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      };

      const onAbort = () => fail(new Error('DECODE_ABORTED'));
      if (signal) signal.addEventListener('abort', onAbort, { once: true });

      const timer = window.setTimeout(() => {
        if (wavMeta) {
          const bytesPerSec = wavMeta.sampleRate * wavMeta.numChannels * (wavMeta.bitsPerSample / 8);
          finish(wavMeta.dataLength / Math.max(1, bytesPerSec));
        } else {
          fail(new Error('MEDIA_METADATA_TIMEOUT'));
        }
      }, 8000);

      media.onloadedmetadata = () => {
        if (Number.isFinite(media.duration) && media.duration > 0) {
          finish(media.duration);
        } else if (media.duration === Infinity) {
          // Some WebM/MP4 streams report Infinity until seeked
          try {
            media.currentTime = 1e6;
          } catch {}
        }
      };

      media.ondurationchange = () => {
        if (Number.isFinite(media.duration) && media.duration > 0) {
          finish(media.duration);
        }
      };

      media.onerror = () => {
        if (wavMeta) {
          const bytesPerSec = wavMeta.sampleRate * wavMeta.numChannels * (wavMeta.bitsPerSample / 8);
          finish(wavMeta.dataLength / Math.max(1, bytesPerSec));
        } else {
          fail(new Error('MEDIA_LOAD_ERROR'));
        }
      };

      media.src = objectUrl;
      media.load();
    });

    throwIfAborted(signal);
    const durationMs = Math.max(40, Math.round(durationSec * 1000));

    let waveformPeaks: Float32Array;
    if (wavMeta && wavMeta.dataLength <= 16 * 1024 * 1024) {
      // Optional super-fast real peak sampling for modest WAV files via slice
      const wavData = await readBlobSliceBytes(
        file,
        wavMeta.dataStart,
        wavMeta.dataStart + wavMeta.dataLength,
        signal
      ).catch(() => null);
      waveformPeaks = wavData
        ? computeWavBytesEnvelope(wavData, wavMeta.numChannels, wavMeta.bitsPerSample, 280)
        : buildImmediateTimelineEnvelope(280);
    } else {
      waveformPeaks = buildImmediateTimelineEnvelope(280);
    }

    return {
      file,
      objectUrl,
      fileName: file.name,
      baseName: stripFileExtension(file.name),
      durationMs,
      sampleRate: wavMeta?.sampleRate || 44100,
      channels: wavMeta?.numChannels || 2,
      isVideo: videoLike,
      waveformPeaks,
    };
  } catch (err) {
    try {
      URL.revokeObjectURL(objectUrl);
    } catch {}
    throw err;
  }
}

function computeWavBytesEnvelope(
  dataBytes: Uint8Array,
  numChannels: number,
  bitsPerSample: number,
  bucketCount: number = 280
): Float32Array {
  const peaks = new Float32Array(bucketCount);
  const bytesPerSample = bitsPerSample / 8;
  const blockAlign = numChannels * bytesPerSample;
  const totalFrames = Math.floor(dataBytes.length / blockAlign);
  if (totalFrames === 0) return buildImmediateTimelineEnvelope(bucketCount);

  const view = new DataView(dataBytes.buffer, dataBytes.byteOffset, dataBytes.byteLength);
  const framesPerBucket = Math.max(1, totalFrames / bucketCount);
  let globalMax = 0;

  for (let b = 0; b < bucketCount; b++) {
    const start = Math.floor(b * framesPerBucket);
    const end = Math.min(totalFrames, Math.max(start + 1, Math.floor((b + 1) * framesPerBucket)));
    const step = Math.max(1, Math.floor((end - start) / 48));
    let localPeak = 0;
    for (let f = start; f < end; f += step) {
      const off = f * blockAlign;
      let val = 0;
      if (bitsPerSample === 8) val = Math.abs(dataBytes[off] - 128) / 128;
      else if (bitsPerSample === 16) val = Math.abs(view.getInt16(off, true)) / 32768;
      else {
        let raw = dataBytes[off] | (dataBytes[off + 1] << 8) | (dataBytes[off + 2] << 16);
        if (raw & 0x800000) raw |= ~0xffffff;
        val = Math.abs(raw) / 8388608;
      }
      if (val > localPeak) localPeak = val;
    }
    peaks[b] = localPeak;
    if (localPeak > globalMax) globalMax = localPeak;
  }

  if (globalMax > 0.0001) {
    const scale = 1 / globalMax;
    for (let b = 0; b < bucketCount; b++) peaks[b] = Math.min(1, peaks[b] * scale);
  }
  return peaks;
}

// ============================================================================
// Pure-TypeScript ISO-BMFF (MP4 / MOV / M4V / 3GP) Time-Window Audio Extractor
// Reads ONLY moov + the exact [startMs..endMs] audio chunks via file.slice()
// ============================================================================

interface Mp4BoxHeader {
  type: string;
  offset: number;
  headerSize: number;
  size: number;
}

function readFourCC(bytes: Uint8Array, offset: number): string {
  if (offset + 4 > bytes.length) return '';
  return String.fromCharCode(
    bytes[offset],
    bytes[offset + 1],
    bytes[offset + 2],
    bytes[offset + 3]
  );
}

function isValidBoxType(tag: string): boolean {
  if (tag.length !== 4) return false;
  for (let i = 0; i < 4; i++) {
    const c = tag.charCodeAt(i);
    if (c < 0x20 || c > 0x7e) return false;
  }
  return true;
}

function iterChildBoxes(bytes: Uint8Array, start: number, end: number): Mp4BoxHeader[] {
  const out: Mp4BoxHeader[] = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let pos = start;
  while (pos + 8 <= end) {
    const size32 = view.getUint32(pos, false);
    const type = readFourCC(bytes, pos + 4);
    if (!isValidBoxType(type)) break;
    let headerSize = 8;
    let size = size32;
    if (size32 === 1) {
      if (pos + 16 > end) break;
      const hi = view.getUint32(pos + 8, false);
      const lo = view.getUint32(pos + 12, false);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size32 === 0) {
      size = end - pos;
    }
    if (!Number.isFinite(size) || size < headerSize || pos + size > end) break;
    out.push({ type, offset: pos, headerSize, size });
    pos += size;
  }
  return out;
}

function findChildBox(
  bytes: Uint8Array,
  start: number,
  end: number,
  targetType: string
): Mp4BoxHeader | null {
  const children = iterChildBoxes(bytes, start, end);
  for (const ch of children) {
    if (ch.type === targetType) return ch;
  }
  return null;
}

function wrapIsoBox(type: string, parts: Uint8Array[]): Uint8Array {
  let payloadLen = 0;
  for (const p of parts) payloadLen += p.byteLength;
  const total = 8 + payloadLen;
  const out = new Uint8Array(total);
  const view = new DataView(out.buffer);
  view.setUint32(0, total, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  let cursor = 8;
  for (const p of parts) {
    out.set(p, cursor);
    cursor += p.byteLength;
  }
  return out;
}

async function scanTopLevelMp4Boxes(file: File, signal?: AbortSignal): Promise<Mp4BoxHeader[]> {
  const boxes: Mp4BoxHeader[] = [];
  let pos = 0;
  let count = 0;
  while (pos + 8 <= file.size && count < 64) {
    throwIfAborted(signal);
    const hdr = await readBlobSliceBytes(file, pos, pos + 16, signal);
    if (hdr.length < 8) break;
    const view = new DataView(hdr.buffer, hdr.byteOffset, hdr.byteLength);
    const size32 = view.getUint32(0, false);
    const type = readFourCC(hdr, 4);
    if (!isValidBoxType(type)) break;

    let headerSize = 8;
    let size = size32;
    if (size32 === 1) {
      if (hdr.length < 16) break;
      const hi = view.getUint32(8, false);
      const lo = view.getUint32(12, false);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size32 === 0) {
      size = file.size - pos;
    }

    if (!Number.isFinite(size) || size < headerSize || pos + size > file.size) break;
    boxes.push({ type, offset: pos, headerSize, size });
    pos += size;
    count++;
  }
  return boxes;
}

function buildDefaultFtypBox(): Uint8Array {
  const ftyp = new Uint8Array(24);
  const view = new DataView(ftyp.buffer);
  view.setUint32(0, 24, false);
  ftyp.set([0x66, 0x74, 0x79, 0x70], 4); // ftyp
  ftyp.set([0x69, 0x73, 0x6f, 0x6d], 8); // isom
  view.setUint32(12, 0x00000200, false);
  ftyp.set([0x69, 0x73, 0x6f, 0x6d], 16); // isom
  ftyp.set([0x6d, 0x70, 0x34, 0x32], 20); // mp42
  return ftyp;
}

type Mp4WindowExtractResult =
  | { kind: 'extracted'; buffer: ArrayBuffer; segmentOriginMs: number }
  | { kind: 'no_audio_track' }
  | { kind: 'unsupported_or_fragmented' };

async function extractMp4AudioTimeWindow(
  file: File,
  startMs: number,
  endMs: number,
  signal?: AbortSignal
): Promise<Mp4WindowExtractResult> {
  const head = await readBlobSliceBytes(file, 0, 12, signal);
  if (head.length < 8) return { kind: 'unsupported_or_fragmented' };
  const headTag = readFourCC(head, 4);
  if (
    headTag !== 'ftyp' &&
    headTag !== 'moov' &&
    headTag !== 'mdat' &&
    headTag !== 'free' &&
    headTag !== 'wide' &&
    headTag !== 'skip'
  ) {
    return { kind: 'unsupported_or_fragmented' };
  }

  const topBoxes = await scanTopLevelMp4Boxes(file, signal);
  const ftypBox = topBoxes.find((b) => b.type === 'ftyp') || null;
  const moovBox = topBoxes.find((b) => b.type === 'moov') || null;
  const hasMoof = topBoxes.some((b) => b.type === 'moof');

  if (!moovBox || moovBox.size > 32 * 1024 * 1024) {
    return { kind: 'unsupported_or_fragmented' };
  }

  const moovBytes = await readBlobSliceBytes(
    file,
    moovBox.offset,
    moovBox.offset + moovBox.size,
    signal
  );
  if (moovBytes.length < moovBox.size) return { kind: 'unsupported_or_fragmented' };

  const moovChildren = iterChildBoxes(moovBytes, moovBox.headerSize, moovBytes.length);
  const mvhdBox = moovChildren.find((b) => b.type === 'mvhd') || null;
  const traks = moovChildren.filter((b) => b.type === 'trak');
  const moovView = new DataView(moovBytes.buffer, moovBytes.byteOffset, moovBytes.byteLength);

  interface ChunkInfo {
    offset: number;
    length: number;
    idx: number;
    firstSample: number;
    sampleCount: number;
    startTicks: number;
    endTicks: number;
  }

  let hasVideoTrack = false;
  let hasSoundTrack = false;

  for (const trak of traks) {
    const mdia = findChildBox(moovBytes, trak.offset + trak.headerSize, trak.offset + trak.size, 'mdia');
    if (!mdia) continue;
    const hdlr = findChildBox(moovBytes, mdia.offset + mdia.headerSize, mdia.offset + mdia.size, 'hdlr');
    if (!hdlr || hdlr.offset + hdlr.headerSize + 12 > hdlr.offset + hdlr.size) continue;
    const handlerType = readFourCC(moovBytes, hdlr.offset + hdlr.headerSize + 8);
    if (handlerType === 'vide') {
      hasVideoTrack = true;
      continue;
    }
    if (handlerType !== 'soun') continue;
    hasSoundTrack = true;

    const tkhd = findChildBox(moovBytes, trak.offset + trak.headerSize, trak.offset + trak.size, 'tkhd');
    const mdhd = findChildBox(moovBytes, mdia.offset + mdia.headerSize, mdia.offset + mdia.size, 'mdhd');
    const minf = findChildBox(moovBytes, mdia.offset + mdia.headerSize, mdia.offset + mdia.size, 'minf');
    if (!minf || !mdhd) continue;

    const smhd = findChildBox(moovBytes, minf.offset + minf.headerSize, minf.offset + minf.size, 'smhd');
    const dinf = findChildBox(moovBytes, minf.offset + minf.headerSize, minf.offset + minf.size, 'dinf');
    const stbl = findChildBox(moovBytes, minf.offset + minf.headerSize, minf.offset + minf.size, 'stbl');
    if (!stbl) continue;

    // Timescale from mdhd
    const mdhdPayload = mdhd.offset + mdhd.headerSize;
    const mdhdVer = moovBytes[mdhdPayload];
    const timescale =
      mdhdVer === 1
        ? moovView.getUint32(mdhdPayload + 20, false)
        : moovView.getUint32(mdhdPayload + 12, false);
    if (!timescale || timescale < 1000) continue;

    // Optional edit list priming/offset (elst)
    let elstMediaOffsetSec = 0;
    const edts = findChildBox(moovBytes, trak.offset + trak.headerSize, trak.offset + trak.size, 'edts');
    if (edts) {
      const elst = findChildBox(moovBytes, edts.offset + edts.headerSize, edts.offset + edts.size, 'elst');
      if (elst && elst.offset + elst.headerSize + 8 <= elst.offset + elst.size) {
        const elstPayload = elst.offset + elst.headerSize;
        const ver = moovBytes[elstPayload];
        const count = moovView.getUint32(elstPayload + 4, false);
        if (count >= 1 && ver === 0 && elstPayload + 20 <= elst.offset + elst.size) {
          const mediaTime = moovView.getInt32(elstPayload + 12, false);
          if (mediaTime > 0) {
            elstMediaOffsetSec = mediaTime / timescale;
          }
        }
      }
    }

    const stblChildren = iterChildBoxes(moovBytes, stbl.offset + stbl.headerSize, stbl.offset + stbl.size);
    const stsdBox = stblChildren.find((b) => b.type === 'stsd') || null;
    const sttsBox = stblChildren.find((b) => b.type === 'stts') || null;
    const stszBox = stblChildren.find((b) => b.type === 'stsz') || null;
    const stscBox = stblChildren.find((b) => b.type === 'stsc') || null;
    const stcoBox = stblChildren.find((b) => b.type === 'stco') || null;
    const co64Box = stblChildren.find((b) => b.type === 'co64') || null;
    const chunkBox = stcoBox || co64Box;

    if (!stsdBox || !sttsBox || !stszBox || !stscBox || !chunkBox) continue;

    // Parse stsz
    const stszPayload = stszBox.offset + stszBox.headerSize;
    if (stszPayload + 12 > stszBox.offset + stszBox.size) continue;
    const constantSampleSize = moovView.getUint32(stszPayload + 4, false);
    const sampleCount = moovView.getUint32(stszPayload + 8, false);
    if (sampleCount === 0 || sampleCount > 2_000_000) continue;

    let sampleSizes: Uint32Array | null = null;
    if (constantSampleSize === 0) {
      if (stszPayload + 12 + sampleCount * 4 > stszBox.offset + stszBox.size) continue;
      sampleSizes = new Uint32Array(sampleCount);
      for (let s = 0; s < sampleCount; s++) {
        sampleSizes[s] = moovView.getUint32(stszPayload + 12 + s * 4, false);
      }
    }

    // Parse stts -> per-sample duration ticks & cumulative start ticks
    const sttsPayload = sttsBox.offset + sttsBox.headerSize;
    if (sttsPayload + 8 > sttsBox.offset + sttsBox.size) continue;
    const sttsCount = moovView.getUint32(sttsPayload + 4, false);
    const sampleDurations = new Uint32Array(sampleCount);
    let sCursor = 0;
    for (let i = 0; i < sttsCount && sCursor < sampleCount; i++) {
      const base = sttsPayload + 8 + i * 8;
      if (base + 8 > sttsBox.offset + sttsBox.size) break;
      const cnt = moovView.getUint32(base, false);
      const delta = moovView.getUint32(base + 4, false);
      const endS = Math.min(sampleCount, sCursor + cnt);
      for (let s = sCursor; s < endS; s++) sampleDurations[s] = delta;
      sCursor = endS;
    }

    // Parse stsc
    const stscPayload = stscBox.offset + stscBox.headerSize;
    if (stscPayload + 8 > stscBox.offset + stscBox.size) continue;
    const stscCount = moovView.getUint32(stscPayload + 4, false);
    if (stscCount === 0 || stscPayload + 8 + stscCount * 12 > stscBox.offset + stscBox.size) continue;
    const stscEntries: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
    for (let i = 0; i < stscCount; i++) {
      const base = stscPayload + 8 + i * 12;
      stscEntries.push({
        firstChunk: moovView.getUint32(base, false),
        samplesPerChunk: moovView.getUint32(base + 4, false),
      });
    }

    // Parse stco / co64
    const chunkPayload = chunkBox.offset + chunkBox.headerSize;
    if (chunkPayload + 8 > chunkBox.offset + chunkBox.size) continue;
    const chunkCount = moovView.getUint32(chunkPayload + 4, false);
    const entryStride = chunkBox.type === 'co64' ? 8 : 4;
    if (chunkCount === 0 || chunkPayload + 8 + chunkCount * entryStride > chunkBox.offset + chunkBox.size) {
      continue;
    }

    const chunks: ChunkInfo[] = [];
    let stscIdx = 0;
    let sampleIdx = 0;
    let tickCursor = 0;
    let corrupt = false;

    for (let c = 0; c < chunkCount; c++) {
      const chunkNum1 = c + 1;
      while (stscIdx + 1 < stscEntries.length && chunkNum1 >= stscEntries[stscIdx + 1].firstChunk) {
        stscIdx++;
      }
      const nSamples = stscEntries[stscIdx].samplesPerChunk;
      const firstSample = sampleIdx;
      const startTicks = tickCursor;
      let chunkByteLen = 0;
      let actualSamples = 0;

      if (constantSampleSize > 0) {
        actualSamples = Math.min(nSamples, sampleCount - sampleIdx);
        chunkByteLen = actualSamples * constantSampleSize;
        for (let k = 0; k < actualSamples; k++) {
          tickCursor += sampleDurations[sampleIdx++];
        }
      } else if (sampleSizes) {
        for (let k = 0; k < nSamples && sampleIdx < sampleCount; k++) {
          chunkByteLen += sampleSizes[sampleIdx];
          tickCursor += sampleDurations[sampleIdx];
          sampleIdx++;
          actualSamples++;
        }
      }

      const offPos = chunkPayload + 8 + c * entryStride;
      const chunkOffset =
        chunkBox.type === 'co64'
          ? moovView.getUint32(offPos, false) * 4294967296 + moovView.getUint32(offPos + 4, false)
          : moovView.getUint32(offPos, false);

      if (
        !Number.isFinite(chunkOffset) ||
        chunkOffset < 0 ||
        chunkByteLen < 0 ||
        chunkOffset + chunkByteLen > file.size
      ) {
        corrupt = true;
        break;
      }
      chunks.push({
        offset: chunkOffset,
        length: chunkByteLen,
        idx: c,
        firstSample,
        sampleCount: actualSamples,
        startTicks,
        endTicks: tickCursor,
      });
    }

    if (corrupt || chunks.length === 0 || !mvhdBox || mvhdBox.headerSize !== 8) continue;

    // Determine exact chunk window covering [startMs - 500ms, endMs + 400ms]
    const targetStartTicks = Math.max(
      0,
      Math.floor(((startMs / 1000) + elstMediaOffsetSec - 0.5) * timescale)
    );
    const targetEndTicks = Math.ceil(((endMs / 1000) + elstMediaOffsetSec + 0.4) * timescale);

    let firstChunk = 0;
    for (let c = 0; c < chunks.length; c++) {
      if (chunks[c].endTicks >= targetStartTicks) {
        firstChunk = Math.max(0, c - 1); // include 1 extra priming chunk
        break;
      }
    }
    let lastChunk = chunks.length - 1;
    for (let c = firstChunk; c < chunks.length; c++) {
      if (chunks[c].startTicks > targetEndTicks) {
        lastChunk = c;
        break;
      }
    }

    const slicedChunks = chunks.slice(firstChunk, lastChunk + 1);
    let slicedAudioBytes = 0;
    for (const ch of slicedChunks) slicedAudioBytes += ch.length;
    if (slicedAudioBytes < 32 || slicedAudioBytes > MAX_EXTRACTED_AUDIO_BYTES) continue;

    const sliceStartAudioMs =
      ((chunks[firstChunk].startTicks / timescale) - elstMediaOffsetSec) * 1000;

    // Rebuild clean self-contained micro-MP4 for ONLY slicedChunks
    const ftypBytes =
      ftypBox && ftypBox.size <= 4096
        ? await readBlobSliceBytes(file, ftypBox.offset, ftypBox.offset + ftypBox.size, signal)
        : buildDefaultFtypBox();

    const mvhdBytes = moovBytes.subarray(mvhdBox.offset, mvhdBox.offset + mvhdBox.size);

    // Collect sliced sample durations & sizes
    const sliceFirstSample = chunks[firstChunk].firstSample;
    const lastCh = chunks[lastChunk];
    const sliceLastSample = lastCh.firstSample + lastCh.sampleCount;
    const sliceSampleCount = Math.max(1, sliceLastSample - sliceFirstSample);

    // Build stts
    const sttsRuns: Array<{ count: number; delta: number }> = [];
    for (let s = sliceFirstSample; s < sliceLastSample; s++) {
      const d = sampleDurations[s];
      if (sttsRuns.length > 0 && sttsRuns[sttsRuns.length - 1].delta === d) {
        sttsRuns[sttsRuns.length - 1].count++;
      } else {
        sttsRuns.push({ count: 1, delta: d });
      }
    }
    const sttsBuf = new Uint8Array(8 + sttsRuns.length * 8);
    const sttsView = new DataView(sttsBuf.buffer);
    sttsView.setUint32(4, sttsRuns.length, false);
    for (let i = 0; i < sttsRuns.length; i++) {
      sttsView.setUint32(8 + i * 8, sttsRuns[i].count, false);
      sttsView.setUint32(8 + i * 8 + 4, sttsRuns[i].delta, false);
    }
    const newStts = wrapIsoBox('stts', [sttsBuf]);

    // Build stsc
    const stscRuns: Array<{ firstChunk1: number; samplesPerChunk: number }> = [];
    for (let i = 0; i < slicedChunks.length; i++) {
      const spc = slicedChunks[i].sampleCount;
      if (stscRuns.length === 0 || stscRuns[stscRuns.length - 1].samplesPerChunk !== spc) {
        stscRuns.push({ firstChunk1: i + 1, samplesPerChunk: spc });
      }
    }
    const stscBuf = new Uint8Array(8 + stscRuns.length * 12);
    const stscView = new DataView(stscBuf.buffer);
    stscView.setUint32(4, stscRuns.length, false);
    for (let i = 0; i < stscRuns.length; i++) {
      stscView.setUint32(8 + i * 12, stscRuns[i].firstChunk1, false);
      stscView.setUint32(8 + i * 12 + 4, stscRuns[i].samplesPerChunk, false);
      stscView.setUint32(8 + i * 12 + 8, 1, false);
    }
    const newStsc = wrapIsoBox('stsc', [stscBuf]);

    // Build stsz
    const stszBuf =
      constantSampleSize > 0
        ? new Uint8Array(12)
        : new Uint8Array(12 + sliceSampleCount * 4);
    const stszView = new DataView(stszBuf.buffer);
    stszView.setUint32(4, constantSampleSize, false);
    stszView.setUint32(8, sliceSampleCount, false);
    if (constantSampleSize === 0 && sampleSizes) {
      for (let i = 0; i < sliceSampleCount; i++) {
        stszView.setUint32(12 + i * 4, sampleSizes[sliceFirstSample + i], false);
      }
    }
    const newStsz = wrapIsoBox('stsz', [stszBuf]);

    // Build placeholder stco (offsets patched right after knowing moov size)
    const stcoBuf = new Uint8Array(8 + slicedChunks.length * 4);
    const stcoView = new DataView(stcoBuf.buffer);
    stcoView.setUint32(4, slicedChunks.length, false);
    const newStco = wrapIsoBox('stco', [stcoBuf]);

    const stsdBytes = moovBytes.subarray(stsdBox.offset, stsdBox.offset + stsdBox.size);
    const newStbl = wrapIsoBox('stbl', [stsdBytes, newStts, newStsc, newStsz, newStco]);

    const minfParts: Uint8Array[] = [];
    if (smhd) minfParts.push(moovBytes.subarray(smhd.offset, smhd.offset + smhd.size));
    if (dinf) minfParts.push(moovBytes.subarray(dinf.offset, dinf.offset + dinf.size));
    minfParts.push(newStbl);
    const newMinf = wrapIsoBox('minf', minfParts);

    const newMdhd = new Uint8Array(moovBytes.subarray(mdhd.offset, mdhd.offset + mdhd.size));
    const sliceTicksTotal = Math.max(1, lastCh.endTicks - chunks[firstChunk].startTicks);
    const newMdhdView = new DataView(newMdhd.buffer, newMdhd.byteOffset, newMdhd.byteLength);
    if (newMdhd[mdhd.headerSize] === 0 && newMdhd.byteLength >= mdhd.headerSize + 20) {
      newMdhdView.setUint32(mdhd.headerSize + 16, sliceTicksTotal, false);
    }

    const hdlrBytes = moovBytes.subarray(hdlr.offset, hdlr.offset + hdlr.size);
    const newMdia = wrapIsoBox('mdia', [newMdhd, hdlrBytes, newMinf]);

    const trakParts: Uint8Array[] = [];
    if (tkhd) trakParts.push(moovBytes.subarray(tkhd.offset, tkhd.offset + tkhd.size));
    trakParts.push(newMdia);
    const newTrak = wrapIsoBox('trak', trakParts);

    const newMoov = wrapIsoBox('moov', [mvhdBytes, newTrak]);
    const newMdatPayloadStart = ftypBytes.byteLength + newMoov.byteLength + 8;

    // Locate stco inside newMoov and patch exact file offsets
    const stcoTagOff = newMoov.byteLength - newStco.byteLength + 16;
    const newMoovView = new DataView(newMoov.buffer, newMoov.byteOffset, newMoov.byteLength);
    const chunkOutPos = new Uint32Array(slicedChunks.length);
    let outCursor = 0;
    for (let i = 0; i < slicedChunks.length; i++) {
      chunkOutPos[i] = outCursor;
      newMoovView.setUint32(stcoTagOff + i * 4, newMdatPayloadStart + outCursor, false);
      outCursor += slicedChunks[i].length;
    }

    // Assemble micro-MP4 and read ONLY the sliced chunks via file.slice()
    const totalOutBytes = newMdatPayloadStart + slicedAudioBytes;
    const outBuffer = new ArrayBuffer(totalOutBytes);
    const outBytes = new Uint8Array(outBuffer);
    const outView = new DataView(outBuffer);

    outBytes.set(ftypBytes, 0);
    outBytes.set(newMoov, ftypBytes.byteLength);
    outView.setUint32(newMdatPayloadStart - 8, 8 + slicedAudioBytes, false);
    outBytes.set([0x6d, 0x64, 0x61, 0x74], newMdatPayloadStart - 4); // "mdat"

    const sortedSlice = slicedChunks
      .map((ch, localIdx) => ({ ch, localIdx }))
      .sort((a, b) => a.ch.offset - b.ch.offset);

    let sIdx = 0;
    let winCount = 0;
    while (sIdx < sortedSlice.length) {
      throwIfAborted(signal);
      const wStart = sortedSlice[sIdx].ch.offset;
      const maxWinEnd = wStart + 4 * 1024 * 1024;
      let wEnd = wStart + sortedSlice[sIdx].ch.length;
      let nextIdx = sIdx + 1;

      while (nextIdx < sortedSlice.length) {
        const nxt = sortedSlice[nextIdx].ch;
        if (nxt.offset - wEnd > 1024 * 1024) break;
        if (nxt.offset + nxt.length > maxWinEnd) break;
        wEnd = Math.max(wEnd, nxt.offset + nxt.length);
        nextIdx++;
      }

      const winBytes = await readBlobSliceBytes(file, wStart, wEnd, signal);
      for (let k = sIdx; k < nextIdx; k++) {
        const { ch, localIdx } = sortedSlice[k];
        if (ch.length <= 0) continue;
        const rel = ch.offset - wStart;
        const relEnd = Math.min(winBytes.length, rel + ch.length);
        if (rel >= 0 && relEnd > rel) {
          outBytes.set(
            winBytes.subarray(rel, relEnd),
            newMdatPayloadStart + chunkOutPos[localIdx]
          );
        }
      }

      sIdx = nextIdx;
      winCount++;
      if (winCount % 4 === 0) await yieldToUi();
    }

    return {
      kind: 'extracted',
      buffer: outBuffer,
      segmentOriginMs: sliceStartAudioMs,
    };
  }

  if (hasVideoTrack && !hasSoundTrack) {
    return { kind: 'no_audio_track' };
  }
  if (hasMoof) {
    return { kind: 'unsupported_or_fragmented' };
  }
  return { kind: 'unsupported_or_fragmented' };
}

// ============================================================================
// Decoders & Real-Time Hidden <video> Capture Fallback (Only for [Start -> End])
// ============================================================================

function decodeAudioBufferCompat(
  ctx: BaseAudioContext,
  arrayBuffer: ArrayBuffer,
  signal?: AbortSignal
): Promise<AudioBuffer> {
  return new Promise<AudioBuffer>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('DECODE_ABORTED'));
      return;
    }
    let settled = false;
    const onAbort = () => {
      if (!settled) {
        settled = true;
        reject(new Error('DECODE_ABORTED'));
      }
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onSuccess = (buf: AudioBuffer) => {
      if (!settled) {
        settled = true;
        cleanup();
        resolve(buf);
      }
    };
    const onError = (err: unknown) => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err instanceof Error ? err : new Error('Unable to decode audio stream.'));
      }
    };

    try {
      const maybePromise = ctx.decodeAudioData(arrayBuffer, onSuccess, onError);
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(onSuccess, onError);
      }
    } catch (err) {
      onError(err);
    }
  });
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('DECODE_ABORTED'));
      return;
    }
    let done = false;
    const onAbort = () => {
      if (!done) {
        done = true;
        window.clearTimeout(timer);
        reject(new Error('DECODE_ABORTED'));
      }
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = window.setTimeout(() => {
      if (!done) {
        done = true;
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(new Error(timeoutMessage));
      }
    }, timeoutMs);

    promise.then(
      (val) => {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          resolve(val);
        }
      },
      (err) => {
        if (!done) {
          done = true;
          window.clearTimeout(timer);
          if (signal) signal.removeEventListener('abort', onAbort);
          reject(err);
        }
      }
    );
  });
}

async function decodeBufferWithFallback(
  arrayBuffer: ArrayBuffer,
  ctx: AudioContext,
  signal?: AbortSignal
): Promise<AudioBuffer> {
  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (OfflineCtx) {
    const copy = arrayBuffer.byteLength <= 12 * 1024 * 1024 ? arrayBuffer.slice(0) : null;
    try {
      const offlineCtx = new OfflineCtx(1, 4410, 44100);
      return await withTimeout(
        decodeAudioBufferCompat(offlineCtx, arrayBuffer, signal),
        9_000,
        'OFFLINE_DECODE_SLOW',
        signal
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'DECODE_ABORTED') throw err;
      if (copy) {
        return decodeAudioBufferCompat(ctx, copy, signal);
      }
      throw err;
    }
  }

  return decodeAudioBufferCompat(ctx, arrayBuffer, signal);
}

/**
 * Fallback ONLY when a video format (e.g. WebM, MKV, fragmented MP4) cannot be
 * decoded via ISO-BMFF time slicing: plays ONLY [startMs -> endMs] through an
 * offscreen <video> + silent GainNode(0) to capture PCM frames directly.
 */
async function captureSegmentViaMediaElement(
  objectUrl: string,
  startMs: number,
  endMs: number,
  ctx: AudioContext,
  signal?: AbortSignal
): Promise<{ monoFloat: Float32Array; sampleRate: number }> {
  const segmentMs = Math.max(40, endMs - startMs);
  if (segmentMs > 45_000) {
    throw new Error('SEGMENT_TOO_LONG_45S');
  }

  return new Promise((resolve, reject) => {
    throwIfAborted(signal);
    const video = document.createElement('video');
    video.playsInline = true;
    video.muted = false; // Must be unmuted so createMediaElementSource outputs non-zero samples
    video.preload = 'auto';

    let settled = false;
    let source: MediaElementAudioSourceNode | null = null;
    let processor: ScriptProcessorNode | null = null;
    let silentGain: GainNode | null = null;
    let timer = 0;
    const chunks: Float32Array[] = [];
    let totalSamples = 0;
    let capturing = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      try {
        video.pause();
      } catch {}
      try {
        if (processor) {
          processor.onaudioprocess = null;
          processor.disconnect();
        }
        if (silentGain) silentGain.disconnect();
        if (source) source.disconnect();
      } catch {}
      try {
        video.removeAttribute('src');
        video.load();
      } catch {}
    };

    const finish = () => {
      if (settled) return;
      settled = true;
      cleanup();
      const targetFrames = Math.max(16, Math.round((segmentMs / 1000) * ctx.sampleRate));
      const mono = new Float32Array(Math.min(targetFrames, Math.max(16, totalSamples)));
      let pos = 0;
      for (const ch of chunks) {
        if (pos >= mono.length) break;
        const copyLen = Math.min(ch.length, mono.length - pos);
        mono.set(ch.subarray(0, copyLen), pos);
        pos += copyLen;
      }
      resolve({ monoFloat: mono, sampleRate: ctx.sampleRate });
    };

    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => fail(new Error('DECODE_ABORTED'));
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    timer = window.setTimeout(() => {
      if (totalSamples > 256) finish();
      else fail(new Error('DECODE_TIMEOUT_15S'));
    }, Math.max(10_000, segmentMs + 6000));

    try {
      video.src = objectUrl;
      source = ctx.createMediaElementSource(video);
      processor = ctx.createScriptProcessor(4096, 2, 2);
      silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      source.connect(processor);
      processor.connect(silentGain);
      silentGain.connect(ctx.destination);

      processor.onaudioprocess = (ev) => {
        if (!capturing || settled) return;
        const left = ev.inputBuffer.getChannelData(0);
        const right = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : left;
        const monoChunk = new Float32Array(left.length);
        for (let i = 0; i < left.length; i++) {
          monoChunk[i] = (left[i] + right[i]) * 0.5;
        }
        chunks.push(monoChunk);
        totalSamples += monoChunk.length;

        if (video.currentTime * 1000 >= endMs || totalSamples >= (segmentMs / 1000) * ctx.sampleRate) {
          capturing = false;
          finish();
        }
      };

      video.onseeked = () => {
        if (settled) return;
        capturing = true;
        video.play().catch((e) => fail(e instanceof Error ? e : new Error('PLAYBACK_CAPTURE_BLOCKED')));
      };

      video.onended = () => {
        if (capturing) finish();
      };

      video.onerror = () => fail(new Error('MEDIA_CAPTURE_ERROR'));

      video.onloadedmetadata = () => {
        if (settled) return;
        video.currentTime = Math.max(0, startMs / 1000);
      };
    } catch (err) {
      fail(err instanceof Error ? err : new Error('MEDIA_CAPTURE_INIT_ERROR'));
    }
  });
}

function encodeMonoFloatTo44100LeWav(
  monoSrc: Float32Array,
  srcRate: number,
  outputBaseName: string
): CroppedWavResult {
  const len = monoSrc.length;
  const edgeSamples = Math.min(16, Math.floor(len / 16));
  for (let i = 0; i < edgeSamples; i++) {
    const w = i / edgeSamples;
    monoSrc[i] *= w;
    monoSrc[len - 1 - i] *= w;
  }

  let outSamples: Int16Array;
  if (srcRate === 44100 || len < 2) {
    outSamples = new Int16Array(len);
    for (let i = 0; i < len; i++) {
      const s = Math.max(-1, Math.min(1, monoSrc[i]));
      outSamples[i] =
        s < 0 ? Math.max(-32768, Math.round(s * 32768)) : Math.min(32767, Math.round(s * 32767));
    }
  } else {
    const ratio = 44100 / srcRate;
    const targetLen = Math.max(1, Math.round(len * ratio));
    outSamples = new Int16Array(targetLen);
    const step = (len - 1) / Math.max(1, targetLen - 1);
    for (let i = 0; i < targetLen; i++) {
      const pos = i * step;
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = monoSrc[idx];
      const s1 = idx + 1 < len ? monoSrc[idx + 1] : s0;
      const interp = Math.max(-1, Math.min(1, s0 + (s1 - s0) * frac));
      outSamples[i] =
        interp < 0
          ? Math.max(-32768, Math.round(interp * 32768))
          : Math.min(32767, Math.round(interp * 32767));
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
  wavView.setUint32(16, 16, true);
  wavView.setUint16(20, 1, true); // PCM
  wavView.setUint16(22, 1, true); // Mono
  wavView.setUint32(24, 44100, true); // 44100 Hz
  wavView.setUint32(28, 88200, true); // ByteRate
  wavView.setUint16(32, 2, true); // BlockAlign
  wavView.setUint16(34, 16, true); // 16-bit
  wavBytes[36] = 0x64; wavBytes[37] = 0x61; wavBytes[38] = 0x74; wavBytes[39] = 0x61; // "data"
  wavView.setUint32(40, dataByteLength, true);

  for (let i = 0; i < targetCount; i++) {
    wavView.setInt16(44 + i * 2, outSamples[i], true);
  }

  const wavBlob = new Blob([new Uint8Array(wavBytes)], { type: 'audio/wav' });
  const suggestedFileName = sanitizeWavFileName(outputBaseName || 'EXTERNAL_LOOP_CUT');

  return {
    wavBytes,
    wavBlob,
    sampleCount: targetCount,
    durationSeconds: targetCount / 44100,
    sizeKb: wavBytes.byteLength / 1024,
    suggestedFileName,
  };
}

export function buildCropped44100Mono16LeWav(
  audioBuffer: AudioBuffer,
  startMs: number,
  endMs: number,
  outputBaseName: string
): CroppedWavResult {
  const srcRate = audioBuffer.sampleRate;
  const totalFrames = audioBuffer.length;
  const startFrame = Math.max(0, Math.min(totalFrames - 2, Math.round((startMs / 1000) * srcRate)));
  const endFrame = Math.max(
    startFrame + 2,
    Math.min(totalFrames, Math.round((endMs / 1000) * srcRate))
  );
  const srcSegmentLen = endFrame - startFrame;
  const numChannels = Math.max(1, audioBuffer.numberOfChannels);

  const chArrays: Float32Array[] = [];
  for (let c = 0; c < numChannels; c++) {
    chArrays.push(audioBuffer.getChannelData(c));
  }

  const monoSrc = new Float32Array(srcSegmentLen);
  for (let i = 0; i < srcSegmentLen; i++) {
    const idx = startFrame + i;
    let sum = 0;
    for (let c = 0; c < numChannels; c++) sum += chArrays[c][idx];
    monoSrc[i] = Math.max(-1, Math.min(1, sum / numChannels));
  }

  return encodeMonoFloatTo44100LeWav(monoSrc, srcRate, outputBaseName);
}

/**
 * Extracts and encodes ONLY the selected [startMs -> endMs] segment from OpenedCutterMedia
 * into 44100 Hz 16-bit Little-Endian Mono WAV without loading large videos into RAM.
 */
export async function exportSelectedMediaSegmentToWav(
  media: OpenedCutterMedia,
  startMs: number,
  endMs: number,
  outputBaseName: string,
  sharedCtx?: AudioContext | null,
  signal?: AbortSignal
): Promise<CroppedWavResult> {
  const ctx = ensureUnlockedAudioContext(sharedCtx);
  if (ctx.state === 'suspended') {
    await Promise.race([
      ctx.resume().catch(() => {}),
      new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
    ]);
  }
  throwIfAborted(signal);

  const safeStartMs = Math.max(0, Math.min(media.durationMs - 20, startMs));
  const safeEndMs = Math.max(safeStartMs + 20, Math.min(media.durationMs, endMs));

  // Path 1: Direct WAV byte-range slice (instantaneous, works on any size WAV)
  const wavMeta = await inspectWavHeaderFromSlices(media.file).catch(() => null);
  if (wavMeta) {
    const bytesPerSample = wavMeta.bitsPerSample / 8;
    const blockAlign = wavMeta.numChannels * bytesPerSample;
    const totalFrames = Math.floor(wavMeta.dataLength / blockAlign);
    const startFrame = Math.max(
      0,
      Math.min(totalFrames - 2, Math.round((safeStartMs / 1000) * wavMeta.sampleRate))
    );
    const endFrame = Math.max(
      startFrame + 2,
      Math.min(totalFrames, Math.round((safeEndMs / 1000) * wavMeta.sampleRate))
    );
    const sliceStartByte = wavMeta.dataStart + startFrame * blockAlign;
    const sliceEndByte = wavMeta.dataStart + endFrame * blockAlign;
    const sliceBytes = await readBlobSliceBytes(media.file, sliceStartByte, sliceEndByte, signal);
    const view = new DataView(sliceBytes.buffer, sliceBytes.byteOffset, sliceBytes.byteLength);
    const frameCount = Math.floor(sliceBytes.length / blockAlign);
    const mono = new Float32Array(frameCount);

    for (let i = 0; i < frameCount; i++) {
      const fOff = i * blockAlign;
      let sum = 0;
      for (let c = 0; c < wavMeta.numChannels; c++) {
        const sOff = fOff + c * bytesPerSample;
        if (wavMeta.bitsPerSample === 8) sum += (sliceBytes[sOff] - 128) / 128;
        else if (wavMeta.bitsPerSample === 16) sum += view.getInt16(sOff, true) / 32768;
        else {
          let raw = sliceBytes[sOff] | (sliceBytes[sOff + 1] << 8) | (sliceBytes[sOff + 2] << 16);
          if (raw & 0x800000) raw |= ~0xffffff;
          sum += raw / 8388608;
        }
      }
      mono[i] = Math.max(-1, Math.min(1, sum / wavMeta.numChannels));
    }

    return encodeMonoFloatTo44100LeWav(mono, wavMeta.sampleRate, outputBaseName);
  }

  // Path 2: Time-sliced ISO-BMFF MP4/MOV/M4V/3GP/M4A audio-track extraction
  const isoWindow = await extractMp4AudioTimeWindow(media.file, safeStartMs, safeEndMs, signal);
  if (isoWindow.kind === 'no_audio_track') {
    throw new Error('VIDEO_HAS_NO_AUDIO');
  }
  if (isoWindow.kind === 'extracted') {
    try {
      const audioBuf = await decodeBufferWithFallback(isoWindow.buffer, ctx, signal);
      const relStart = Math.max(0, safeStartMs - isoWindow.segmentOriginMs);
      const relEnd = Math.max(relStart + 20, safeEndMs - isoWindow.segmentOriginMs);
      return buildCropped44100Mono16LeWav(audioBuf, relStart, relEnd, outputBaseName);
    } catch (err) {
      if (err instanceof Error && err.message === 'DECODE_ABORTED') throw err;
      // Fall through to Path 4 hardware <video> capture
    }
  }

  // Path 3: Direct small compressed audio (MP3 / OGG / AAC <= 25 MB, non-video)
  if (!media.isVideo && media.file.size <= MAX_CUTTER_FILE_BYTES) {
    try {
      const fullBuf = await readBlobArrayBufferSafely(media.file, signal);
      const audioBuf = await withTimeout(
        decodeBufferWithFallback(fullBuf, ctx, signal),
        CUTTER_DECODE_TIMEOUT_MS,
        'DECODE_TIMEOUT_15S',
        signal
      );
      return buildCropped44100Mono16LeWav(audioBuf, safeStartMs, safeEndMs, outputBaseName);
    } catch (err) {
      if (err instanceof Error && err.message === 'DECODE_ABORTED') throw err;
      // Fall through to Path 4 capture
    }
  }

  // Path 4: Offscreen <video> live segment capture ONLY for [safeStartMs -> safeEndMs]
  const captured = await captureSegmentViaMediaElement(
    media.objectUrl,
    safeStartMs,
    safeEndMs,
    ctx,
    signal
  );
  return encodeMonoFloatTo44100LeWav(captured.monoFloat, captured.sampleRate, outputBaseName);
}

export async function exportCroppedWavForKeyboard(
  cropped: CroppedWavResult,
  dialogTitle: string = 'Export Loop / Voice .WAV'
): Promise<{ fileName: string; nativeShared: boolean }> {
  const fileName = cropped.suggestedFileName;
  const isNative = typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();

  if (isNative) {
    const base64Data = uint8ArrayToBase64(cropped.wavBytes);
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

  triggerWebBlobDownload(cropped.wavBlob, fileName);
  return { fileName, nativeShared: false };
}
