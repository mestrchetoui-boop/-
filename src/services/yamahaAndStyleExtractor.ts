import JSZip from 'jszip';
import {
  KorgSetFileEntry,
  LoadedKorgSet,
  inspectKorgFileHeader,
  isHiddenOsMetadataPath,
  readSetFromRawEntries,
} from './korgSetEngine';
import {
  BatchSaveWavResult,
  ExtractedKorgAudioSample,
  KorgSampleCategory,
  batchSaveExtractedWavFiles,
  buildWavFromBigEndianPcm,
  classifySampleCategory,
  exportExtractedWavFile,
  extractAllRealSamplesFromLoadedSet,
  midiNoteToNoteName,
  sanitizeWavFileName,
} from './korgPcmWavExtractor';

export type UnifiedPlatformBadge = 'KORG PA' | 'YAMAHA' | 'KRONOS';

export interface UnifiedExtractorItem {
  id: string;
  platformBadge: UnifiedPlatformBadge;
  sampleCategory: KorgSampleCategory;
  displayTitle: string;
  sourceFileName: string;
  rootKeyLabel: string | null;
  durationSeconds: number;
  sizeKb: number;
  wavSample: ExtractedKorgAudioSample;
  suggestedFileName: string;
}

export interface UnifiedExtractorOutcome {
  sourceLabel: string;
  filesScanned: number;
  items: UnifiedExtractorItem[];
  skippedEncryptedFiles: string[];
  errorAr: string | null;
  errorEn: string | null;
}

const VALID_RATES = new Set([
  8000, 11025, 12000, 16000, 22050, 24000, 31250, 32000, 44100, 48000, 64000, 88200, 96000,
]);

const NOISE_LABELS = new Set([
  'KORG', 'KORF', 'STY1', 'PCG1', 'KMP1', 'KSF1', 'SMP1', 'SMD1', 'PCM1', 'PRF1', 'PAD1',
  'RIFF', 'WAVE', 'FMT ', 'DATA', 'WDAT', 'XPIH', 'SMPL', 'WINF', 'YMH1', 'YAMA', 'YAMAHA',
  'USER', 'NONE', 'EMPTY', 'HEADER', 'ZLIB',
]);

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function matchTag(bytes: Uint8Array, offset: number, tag: string): boolean {
  if (offset < 0 || offset + tag.length > bytes.length) return false;
  for (let i = 0; i < tag.length; i++) {
    if (bytes[offset + i] !== tag.charCodeAt(i)) return false;
  }
  return true;
}

function readAscii(bytes: Uint8Array, start: number, maxLen: number): string {
  const end = Math.min(bytes.length, start + maxLen);
  let out = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    if (b === 0) break;
    if (b >= 32 && b <= 126) out += String.fromCharCode(b);
  }
  return out.trim();
}

function isCleanLabel(raw: string): boolean {
  const s = raw.trim().replace(/\s+/g, ' ');
  if (s.length < 2 || s.length > 32) return false;
  if (!/[A-Za-z0-9]/.test(s) || !/[A-Za-z]/.test(s)) return false;
  if (/[^A-Za-z0-9 _\-.+#()/']/.test(s)) return false;
  const upper = s.toUpperCase();
  if (NOISE_LABELS.has(upper)) return false;
  if (/^(.)\1{2,}$/.test(upper)) return false;
  return true;
}

function detectPlatformFromKorgEntry(
  entry: KorgSetFileEntry,
  sample: ExtractedKorgAudioSample
): UnifiedPlatformBadge {
  const ext = entry.ext.toUpperCase();
  const rel = entry.relativePath.toUpperCase();
  if (ext === 'KSF' || rel.includes('KRONOS') || sample.sourceFileName.toUpperCase().endsWith('.KSF')) {
    return 'KRONOS';
  }
  if (ext === 'PPF' || ext === 'UVN' || ext === 'TVN') {
    return 'YAMAHA';
  }
  return 'KORG PA';
}

function analyzeSignedPcmEndianness(
  bytes: Uint8Array,
  start: number,
  lengthBytes: number
): {
  isValid: boolean;
  isLittleEndian: boolean;
  peak: number;
} {
  const safeStart = Math.max(0, start);
  const safeLen = Math.min(lengthBytes, bytes.length - safeStart) & ~1;
  if (safeLen < 128) return { isValid: false, isLittleEndian: false, peak: 0 };

  const view = new DataView(bytes.buffer, bytes.byteOffset + safeStart, safeLen);
  const totalSamples = safeLen / 2;
  const checkSamples = Math.min(totalSamples, 12000);
  const step = totalSamples > checkSamples ? Math.max(1, Math.floor(totalSamples / checkSamples)) : 1;

  let peakBE = 0;
  let peakLE = 0;
  let sumSqBE = 0;
  let sumSqLE = 0;
  let diffBE = 0;
  let diffLE = 0;
  let count = 0;
  let asciiCount = 0;

  for (let s = 0; s + 1 < totalSamples; s += step) {
    const pos = s * 2;
    const sBE = view.getInt16(pos, false);
    const sLE = view.getInt16(pos, true);
    const nBE = view.getInt16((s + 1) * 2, false);
    const nLE = view.getInt16((s + 1) * 2, true);

    const aBE = Math.abs(sBE);
    const aLE = Math.abs(sLE);
    if (aBE > peakBE) peakBE = aBE;
    if (aLE > peakLE) peakLE = aLE;
    sumSqBE += sBE * sBE;
    sumSqLE += sLE * sLE;
    diffBE += Math.abs(nBE - sBE);
    diffLE += Math.abs(nLE - sLE);

    const b0 = bytes[safeStart + pos];
    const b1 = bytes[safeStart + pos + 1];
    if ((b0 >= 0x20 && b0 <= 0x7e) || b0 === 0x00) asciiCount++;
    if ((b1 >= 0x20 && b1 <= 0x7e) || b1 === 0x00) asciiCount++;
    count++;
  }

  if (count < 16) return { isValid: false, isLittleEndian: false, peak: 0 };

  const avgDiffBE = diffBE / count;
  const avgDiffLE = diffLE / count;
  const isLittleEndian = avgDiffLE < avgDiffBE * 0.92;
  const peak = isLittleEndian ? peakLE : peakBE;
  const rms = Math.sqrt((isLittleEndian ? sumSqLE : sumSqBE) / count);
  const bestDiff = isLittleEndian ? avgDiffLE : avgDiffBE;
  const otherDiff = isLittleEndian ? avgDiffBE : avgDiffLE;

  const mostlyAsciiOrZero = asciiCount / (count * 2) > 0.94 && peak < 18000;
  const notEncryptedNoise = bestDiff < 17500 && (bestDiff <= otherDiff * 0.9 || bestDiff < 9500);

  return {
    isValid: peak >= 60 && rms >= 12 && !mostlyAsciiOrZero && notEncryptedNoise,
    isLittleEndian,
    peak,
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

function convert24BitLeTo16BitBigEndian(le24Bytes: Uint8Array): Uint8Array {
  const frames = Math.floor(le24Bytes.byteLength / 3);
  const out = new Uint8Array(frames * 2);
  for (let i = 0; i < frames; i++) {
    out[i * 2] = le24Bytes[i * 3 + 2];
    out[i * 2 + 1] = le24Bytes[i * 3 + 1];
  }
  return out;
}

async function tryInflateZlibAtOffsets(bytes: Uint8Array): Promise<Uint8Array | null> {
  if (typeof DecompressionStream === 'undefined' || bytes.length < 24) return null;
  for (const off of [0, 8, 12, 16, 20, 24, 32, 48, 64]) {
    if (off + 6 >= bytes.length) continue;
    const b0 = bytes[off];
    const b1 = bytes[off + 1];
    if (b0 === 0x78 && (b1 === 0x9c || b1 === 0xda || b1 === 0x01 || b1 === 0x5e)) {
      try {
        const ds = new DecompressionStream('deflate');
        const inflated = await new Response(
          new Blob([new Uint8Array(bytes.subarray(off))]).stream().pipeThrough(ds)
        ).arrayBuffer();
        const out = new Uint8Array(inflated);
        if (out.byteLength >= 128) return out;
      } catch {
        // Ignore invalid zlib stream
      }
    }
  }
  return null;
}

/**
 * Extracts genuine Yamaha Instrument Voices (.PPF, .UVN, .TVN) into
 * standard 44100 Hz 16-bit Little-Endian Mono WAVs strictly bounded by exact Start/End chunk offsets.
 */
export async function extractRealYamahaVoices(
  entry: KorgSetFileEntry,
  manifestNameHint?: string | null
): Promise<UnifiedExtractorItem[]> {
  const items: UnifiedExtractorItem[] = [];
  const inflated = await tryInflateZlibAtOffsets(entry.bytes);
  const working = inflated || entry.bytes;
  const wasDecompressed = Boolean(inflated);
  const view = new DataView(working.buffer, working.byteOffset, working.byteLength);

  // Strategy 1: Exact RIFF/WAVE sub-streams inside Yamaha Expansion packs
  const usedRanges: Array<{ start: number; end: number }> = [];
  let pos = 0;
  let embeddedIndex = 0;

  while (pos + 44 <= working.length) {
    if (matchTag(working, pos, 'RIFF') && matchTag(working, pos + 8, 'WAVE')) {
      const riffDeclaredSize = view.getUint32(pos + 4, true);
      const riffEnd =
        riffDeclaredSize >= 36 && pos + 8 + riffDeclaredSize <= working.length
          ? pos + 8 + riffDeclaredSize
          : working.length;

      let fmtRate = 44100;
      let fmtChannels: 1 | 2 = 1;
      let fmtBits = 16;
      let dataOffset = -1;
      let dataLen = 0;
      let sampleNameHint = '';
      let rootKeyMidi: number | null = null;

      let subPos = pos + 12;
      while (subPos + 8 <= riffEnd) {
        const tag = readAscii(working, subPos, 4);
        const chunkSz = view.getUint32(subPos + 4, true);
        if (chunkSz > riffEnd - (subPos + 8)) break;

        if (tag === 'fmt ' && chunkSz >= 16) {
          const ch = view.getUint16(subPos + 10, true);
          const sr = view.getUint32(subPos + 12, true);
          const bps = view.getUint16(subPos + 22, true);
          if (VALID_RATES.has(sr)) fmtRate = sr;
          fmtChannels = ch === 2 ? 2 : 1;
          if (bps === 8 || bps === 16 || bps === 24) fmtBits = bps;
        } else if (tag === 'data') {
          dataOffset = subPos + 8;
          dataLen = Math.min(chunkSz, riffEnd - dataOffset);
        } else if (tag === 'smpl' && chunkSz >= 20) {
          const unityNote = view.getUint32(subPos + 20, true);
          if (unityNote >= 21 && unityNote <= 108) rootKeyMidi = unityNote;
        } else if (tag === 'INAM' || tag === 'NAME') {
          const cand = readAscii(working, subPos + 8, Math.min(32, chunkSz));
          if (isCleanLabel(cand)) sampleNameHint = cand;
        }

        subPos += 8 + chunkSz + (chunkSz % 2);
      }

      if (dataOffset > 0 && dataLen >= 128) {
        const dataEnd = dataOffset + dataLen;
        const overlaps = usedRanges.some((r) => dataOffset < r.end && dataEnd > r.start);
        if (!overlaps) {
          usedRanges.push({ start: dataOffset, end: dataEnd });
          const rawData = working.subarray(dataOffset, dataEnd);
          let beBytes: Uint8Array;
          let bitDepthForWav: 8 | 16 = 16;

          if (fmtBits === 8) {
            beBytes = new Uint8Array(rawData.byteLength);
            for (let i = 0; i < rawData.byteLength; i++) {
              beBytes[i] = (rawData[i] - 128) & 0xff;
            }
            bitDepthForWav = 8;
          } else if (fmtBits === 24) {
            beBytes = convert24BitLeTo16BitBigEndian(rawData);
          } else {
            beBytes = swap16BitToBigEndian(rawData);
          }

          const wav = buildWavFromBigEndianPcm(beBytes, fmtRate, bitDepthForWav, fmtChannels);
          if (wav.peakAmplitude >= 24 && wav.sampleCount >= 48) {
            embeddedIndex++;
            const baseTitle = sampleNameHint || manifestNameHint || stripExt(entry.fileName);
            const name =
              embeddedIndex > 1 && !sampleNameHint
                ? `${baseTitle}_#${embeddedIndex}`
                : baseTitle;
            const rootKeyLabel = midiNoteToNoteName(rootKeyMidi);

            const riffCategory = classifySampleCategory({
              name,
              instrumentName: manifestNameHint || baseTitle,
              programName: manifestNameHint || null,
              sourceFileName: entry.fileName,
              rootKeyMidi,
              durationSeconds: wav.durationSeconds,
            });
            const wavSample: ExtractedKorgAudioSample = {
              id: `${entry.relativePath}::ymh_riff_${dataOffset}`,
              name,
              displayTitle:
                baseTitle.toUpperCase() !== stripExt(entry.fileName).toUpperCase()
                  ? `${name} — ${entry.fileName}`
                  : name,
              instrumentName: manifestNameHint || baseTitle,
              multisampleName: null,
              programName: manifestNameHint || null,
              sampleCategory: riffCategory,
              rootKeyMidi,
              rootKeyLabel,
              sourceFileName: entry.fileName,
              sourceRelativePath: entry.relativePath,
              sourceSampleRate: fmtRate,
              targetSampleRate: 44100,
              bitDepth: 16,
              channels: 1,
              byteOffset: dataOffset,
              rawPcmByteLength: dataLen,
              sampleCount: wav.sampleCount,
              durationSeconds: wav.durationSeconds,
              sizeKb: wav.wavBytes.byteLength / 1024,
              peakAmplitude: wav.peakAmplitude,
              wasDecompressed,
              wavBytes: wav.wavBytes,
              wavBlob: wav.wavBlob,
              suggestedFileName: sanitizeWavFileName(
                rootKeyLabel ? `${name}_${rootKeyLabel}` : name
              ),
            };

            items.push({
              id: wavSample.id,
              platformBadge: 'YAMAHA',
              sampleCategory: riffCategory,
              displayTitle: wavSample.displayTitle,
              sourceFileName: entry.fileName,
              rootKeyLabel,
              durationSeconds: wavSample.durationSeconds,
              sizeKb: wavSample.sizeKb,
              wavSample,
              suggestedFileName: wavSample.suggestedFileName,
            });
          }
        }
      }

      pos = Math.max(pos + 4, riffEnd);
      continue;
    }
    pos++;
  }

  // Strategy 2: Yamaha UVN / TVN / PPF IFF wave chunks (WDAT / WAVE / SMPL / DATA)
  if (items.length === 0) {
    let headerName = manifestNameHint || '';
    for (let off = 0; off < Math.min(working.length - 4, 512); off++) {
      if (matchTag(working, off, 'XPIH') || matchTag(working, off, 'NAME') || matchTag(working, off, 'CSEG')) {
        const cand = readAscii(working, off + 8, 32);
        if (isCleanLabel(cand)) {
          headerName = cand;
          break;
        }
      }
    }
    if (!headerName) {
      headerName = stripExt(entry.fileName);
    }

    let cPos = 0;
    let chunkIdx = 0;
    while (cPos + 32 < working.length) {
      const isWaveChunk =
        matchTag(working, cPos, 'WDAT') ||
        matchTag(working, cPos, 'WAVE') ||
        matchTag(working, cPos, 'SMPL') ||
        matchTag(working, cPos, 'DATA') ||
        matchTag(working, cPos, 'SDAT');

      if (isWaveChunk) {
        const szBE = view.getUint32(cPos + 4, false);
        const szLE = view.getUint32(cPos + 4, true);
        const chunkSz =
          szBE >= 256 && cPos + 8 + szBE <= working.length
            ? szBE
            : szLE >= 256 && cPos + 8 + szLE <= working.length
            ? szLE
            : 0;

        if (chunkSz >= 256) {
          const payloadStart = cPos + 8;
          const chunkEnd = payloadStart + chunkSz;
          let foundAudioStart = -1;
          let foundLE = false;

          for (
            let probe = payloadStart;
            probe <= Math.min(payloadStart + 128, chunkEnd - 256);
            probe += 4
          ) {
            const check = analyzeSignedPcmEndianness(
              working,
              probe,
              Math.min(16384, chunkEnd - probe)
            );
            if (check.isValid) {
              foundAudioStart = probe;
              foundLE = check.isLittleEndian;
              break;
            }
          }

          if (foundAudioStart >= 0) {
            const pcmLen = (chunkEnd - foundAudioStart) & ~1;
            const pcmEnd = foundAudioStart + pcmLen;
            const overlaps = usedRanges.some((r) => foundAudioStart < r.end && pcmEnd > r.start);
            if (!overlaps && pcmLen >= 128) {
              usedRanges.push({ start: foundAudioStart, end: pcmEnd });
              const rawSlice = working.subarray(foundAudioStart, pcmEnd);
              const beBytes = foundLE ? swap16BitToBigEndian(rawSlice) : rawSlice;

              let detectedRate = 44100;
              for (let m = Math.max(0, cPos - 32); m <= Math.min(working.length - 4, cPos + 64); m++) {
                const rBE = view.getUint32(m, false);
                const rLE = view.getUint32(m, true);
                if (VALID_RATES.has(rBE)) {
                  detectedRate = rBE;
                  break;
                }
                if (VALID_RATES.has(rLE)) {
                  detectedRate = rLE;
                  break;
                }
              }

              const wav = buildWavFromBigEndianPcm(beBytes, detectedRate, 16, 1);
              if (wav.peakAmplitude >= 24 && wav.sampleCount >= 48) {
                chunkIdx++;
                const itemName = chunkIdx > 1 ? `${headerName}_#${chunkIdx}` : headerName;
                const wdatCategory = classifySampleCategory({
                  name: itemName,
                  instrumentName: headerName,
                  programName: headerName,
                  sourceFileName: entry.fileName,
                  durationSeconds: wav.durationSeconds,
                });
                const wavSample: ExtractedKorgAudioSample = {
                  id: `${entry.relativePath}::ymh_wdat_${foundAudioStart}`,
                  name: itemName,
                  displayTitle:
                    headerName.toUpperCase() !== stripExt(entry.fileName).toUpperCase()
                      ? `${itemName} — ${entry.fileName}`
                      : itemName,
                  instrumentName: headerName,
                  multisampleName: null,
                  programName: headerName,
                  sampleCategory: wdatCategory,
                  rootKeyMidi: null,
                  rootKeyLabel: null,
                  sourceFileName: entry.fileName,
                  sourceRelativePath: entry.relativePath,
                  sourceSampleRate: detectedRate,
                  targetSampleRate: 44100,
                  bitDepth: 16,
                  channels: 1,
                  byteOffset: foundAudioStart,
                  rawPcmByteLength: pcmLen,
                  sampleCount: wav.sampleCount,
                  durationSeconds: wav.durationSeconds,
                  sizeKb: wav.wavBytes.byteLength / 1024,
                  peakAmplitude: wav.peakAmplitude,
                  wasDecompressed,
                  wavBytes: wav.wavBytes,
                  wavBlob: wav.wavBlob,
                  suggestedFileName: sanitizeWavFileName(itemName),
                };

                items.push({
                  id: wavSample.id,
                  platformBadge: 'YAMAHA',
                  sampleCategory: wdatCategory,
                  displayTitle: wavSample.displayTitle,
                  sourceFileName: entry.fileName,
                  rootKeyLabel: null,
                  durationSeconds: wavSample.durationSeconds,
                  sizeKb: wavSample.sizeKb,
                  wavSample,
                  suggestedFileName: wavSample.suggestedFileName,
                });
              }
            }
          }
          cPos = chunkEnd;
          continue;
        }
      }
      cPos++;
    }
  }

  return items;
}

/**
 * Unpacks Yamaha .PPF archives (ZIP-based Expansion Packs) + parses XML voice hints,
 * returning expanded virtual entries alongside all non-PPF entries.
 */
async function expandPpfContainersInLoadedSet(loaded: LoadedKorgSet): Promise<{
  expandedEntries: KorgSetFileEntry[];
  xmlNameHints: Map<string, string>;
}> {
  const expandedEntries: KorgSetFileEntry[] = [];
  const xmlNameHints = new Map<string, string>();
  const xmlDecoder = new TextDecoder('utf-8', { fatal: false });

  const parseXmlHints = (bytes: Uint8Array) => {
    const text = xmlDecoder.decode(bytes);
    const matches = text.matchAll(
      /<(?:Voice|Wave|Item)[^>]*\bname=["']([^"']{2,40})["'][^>]*>/gi
    );
    for (const m of matches) {
      const name = m[1].trim();
      const fileMatch = m[0].match(/(?:path|file|src)=["']([^"']+)["']/i);
      if (fileMatch) {
        const fname = fileMatch[1].split(/[\\/]/).pop()?.toUpperCase();
        if (fname) xmlNameHints.set(fname, name);
      }
    }
  };

  for (const entry of loaded.files) {
    if (entry.ext === 'XML') {
      parseXmlHints(entry.bytes);
      continue;
    }

    if (entry.ext === 'PPF' && entry.bytes.length >= 4 && entry.bytes[0] === 0x50 && entry.bytes[1] === 0x4b) {
      try {
        const zip = await JSZip.loadAsync(entry.bytes);
        const promises: Promise<void>[] = [];
        zip.forEach((relPath, obj) => {
          if (obj.dir || isHiddenOsMetadataPath(relPath)) return;
          promises.push(
            obj.async('uint8array').then((bytes) => {
              const fname = relPath.split('/').pop() || relPath;
              const ext = fname.includes('.') ? fname.split('.').pop()!.toUpperCase() : '';
              if (ext === 'XML') {
                parseXmlHints(bytes);
                return;
              }
              if (ext === 'STY') return; // Strictly voices & instruments only
              const folder =
                ext === 'PCM'
                  ? 'PCM'
                  : ext === 'KMP' || ext === 'KSF'
                  ? 'MULTISMP'
                  : ext === 'PCG'
                  ? 'SOUND'
                  : 'OTHER';
              expandedEntries.push({
                id: `${entry.relativePath}::${relPath}::${bytes.byteLength}`,
                folder,
                relativePath: `${entry.fileName}/${relPath}`,
                fileName: fname,
                ext,
                sizeBytes: bytes.byteLength,
                bytes,
                contentHash: `${bytes.byteLength}`,
                header: inspectKorgFileHeader(bytes, fname, folder),
                sourceSetName: entry.fileName,
              });
            })
          );
        });
        await Promise.all(promises);
        continue;
      } catch {
        // Not a ZIP .PPF; fall through as raw binary Yamaha container
      }
    }

    expandedEntries.push(entry);
  }

  return { expandedEntries, xmlNameHints };
}

/**
 * Extracts real musical instrument & voice WAV samples ONLY across:
 * - Korg Kronos (.ksc, .ksf, .kmp)
 * - Korg Pa (.pcm, .kmp, .pcg, .zip)
 * - Yamaha (.ppf, .uvn, .tvn)
 */
export async function extractUnifiedVoicesFromLoadedSet(
  loaded: LoadedKorgSet
): Promise<UnifiedExtractorOutcome> {
  const { expandedEntries, xmlNameHints } = await expandPpfContainersInLoadedSet(loaded);
  const voiceOnlyEntries = expandedEntries.filter(
    (f) => f.ext.toUpperCase() !== 'STY' && f.folder !== 'STYLE'
  );
  const expandedLoaded: LoadedKorgSet = {
    ...loaded,
    files: voiceOnlyEntries,
    totalBytes: voiceOnlyEntries.reduce((sum, f) => sum + f.sizeBytes, 0),
  };

  const items: UnifiedExtractorItem[] = [];
  const skippedSet = new Set<string>();
  const seenIds = new Set<string>();

  // 1. Korg Kronos (.ksc / .ksf / .kmp) & Korg Pa (.pcm / .kmp / .pcg) Voices WAV
  const korgOutcome = await extractAllRealSamplesFromLoadedSet(expandedLoaded);
  const entryByPath = new Map<string, KorgSetFileEntry>();
  for (const f of voiceOnlyEntries) entryByPath.set(f.relativePath, f);

  for (const sample of korgOutcome.samples) {
    if (seenIds.has(sample.id)) continue;
    seenIds.add(sample.id);
    const srcEntry = entryByPath.get(sample.sourceRelativePath);
    const badge = srcEntry
      ? detectPlatformFromKorgEntry(srcEntry, sample)
      : sample.sourceFileName.toUpperCase().endsWith('.KSF')
      ? 'KRONOS'
      : 'KORG PA';

    items.push({
      id: sample.id,
      platformBadge: badge,
      sampleCategory: sample.sampleCategory,
      displayTitle: sample.displayTitle || sample.name,
      sourceFileName: sample.sourceFileName,
      rootKeyLabel: sample.rootKeyLabel,
      durationSeconds: sample.durationSeconds,
      sizeKb: sample.sizeKb,
      wavSample: sample,
      suggestedFileName: sample.suggestedFileName,
    });
  }
  for (const sk of korgOutcome.skippedEncryptedFiles) {
    skippedSet.add(sk);
  }

  // 2. Yamaha Voices (.PPF, .UVN, .TVN)
  const yamahaVoiceEntries = voiceOnlyEntries.filter((f) =>
    ['PPF', 'UVN', 'TVN', 'WAV'].includes(f.ext.toUpperCase())
  );
  for (const yEntry of yamahaVoiceEntries) {
    const hint = xmlNameHints.get(yEntry.fileName.toUpperCase()) || null;
    const extracted = await extractRealYamahaVoices(yEntry, hint);
    if (extracted.length > 0) {
      for (const it of extracted) {
        if (!seenIds.has(it.id)) {
          seenIds.add(it.id);
          items.push(it);
        }
      }
    } else if (yEntry.ext !== 'PPF') {
      skippedSet.add(yEntry.fileName);
    }
  }

  const skippedEncryptedFiles = Array.from(skippedSet);
  const errorAr =
    items.length === 0
      ? skippedEncryptedFiles.length > 0
        ? `تعذر فك تشفير عينات الأصوات في: ${skippedEncryptedFiles.slice(0, 4).join('، ')}`
        : korgOutcome.errorAr ||
          'لم يتم العثور على عينات أصوات غير مشفرة (.KSF / .PCM / .UVN / .TVN / .PPF) في الملفات المختارة.'
      : null;
  const errorEn =
    items.length === 0
      ? skippedEncryptedFiles.length > 0
        ? `Could not decode voice samples in: ${skippedEncryptedFiles.slice(0, 4).join(', ')}`
        : korgOutcome.errorEn ||
          'No unencrypted voice samples (.KSF, .PCM, .UVN, .TVN, .PPF) were found in the selection.'
      : null;

  return {
    sourceLabel: loaded.setName,
    filesScanned: voiceOnlyEntries.length,
    items,
    skippedEncryptedFiles,
    errorAr,
    errorEn,
  };
}

export async function extractUnifiedVoicesFromFileList(
  fileList: FileList | File[]
): Promise<UnifiedExtractorOutcome> {
  const arr = Array.from(fileList);
  if (arr.length === 0) {
    return {
      sourceLabel: 'EMPTY',
      filesScanned: 0,
      items: [],
      skippedEncryptedFiles: [],
      errorAr: 'لم يتم اختيار أي ملف.',
      errorEn: 'No files selected.',
    };
  }

  const VOICE_ZIP_EXTS = new Set([
    'KSC', 'KSF', 'KMP', 'PCM', 'PCG', 'PPF', 'UVN', 'TVN', 'WAV', 'XML',
  ]);

  const allEntries: KorgSetFileEntry[] = [];
  let hasZipInput = false;
  for (const file of arr) {
    if (isHiddenOsMetadataPath(file.name)) continue;
    if (/\.zip$/i.test(file.name)) {
      hasZipInput = true;
      const zip = await JSZip.loadAsync(file);
      const zipItems: Array<{ relPath: string; fname: string; ext: string; obj: JSZip.JSZipObject }> = [];
      zip.forEach((relPath, obj) => {
        if (obj.dir || isHiddenOsMetadataPath(relPath)) return;
        const fname = relPath.split('/').pop() || relPath;
        const ext = fname.includes('.') ? fname.split('.').pop()!.toUpperCase() : '';
        if (!VOICE_ZIP_EXTS.has(ext)) return;
        zipItems.push({ relPath, fname, ext, obj });
      });

      for (let zIdx = 0; zIdx < zipItems.length; zIdx++) {
        if (zIdx > 0 && zIdx % 8 === 0) {
          await new Promise<void>((resolve) => window.setTimeout(resolve, 0));
        }
        const { relPath, fname, ext, obj } = zipItems[zIdx];
        const bytes = await obj.async('uint8array');
        const folder =
          ext === 'PCM'
            ? 'PCM'
            : ext === 'KMP' || ext === 'KSF'
            ? 'MULTISMP'
            : ext === 'PCG'
            ? 'SOUND'
            : 'OTHER';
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
      }
    }
  }

  if (hasZipInput && allEntries.length === 0) {
    return {
      sourceLabel: arr[0].name,
      filesScanned: 0,
      items: [],
      skippedEncryptedFiles: [],
      errorAr: 'لم يتم العثور على ملفات أصوات (.PCM / .KMP / .PCG / .KSF / .PPF / .UVN) داخل الأرشيف.',
      errorEn: 'No voice/sample files (.PCM, .KMP, .PCG, .KSF, .PPF, .UVN) were found inside the ZIP archive.',
    };
  }

  if (allEntries.length > 0) {
    const nonZipFiles = arr.filter((f) => !/\.zip$/i.test(f.name));
    for (const file of nonZipFiles) {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const ext = file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : '';
      if (ext === 'STY') continue;
      const folder =
        ext === 'PCM'
          ? 'PCM'
          : ext === 'KMP' || ext === 'KSF'
          ? 'MULTISMP'
          : ext === 'PCG'
          ? 'SOUND'
          : 'OTHER';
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

    const loaded: LoadedKorgSet = {
      setName: arr[0].name,
      sourceType: 'folder',
      loadedAt: Date.now(),
      ignoredHiddenCount: 0,
      files: allEntries,
      totalBytes: allEntries.reduce((acc, e) => acc + e.sizeBytes, 0),
    };
    return extractUnifiedVoicesFromLoadedSet(loaded);
  }

  const rawEntries = arr.map((file) => ({
    relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    file,
  }));
  const firstStem = arr[0]?.name ? stripExt(arr[0].name).replace(/\.set$/i, '') : 'KORG_BANK';
  const fallbackSetName = arr.length === 1 ? `${firstStem}.SET` : 'KORG_BANKS.SET';
  const loaded = await readSetFromRawEntries(rawEntries, fallbackSetName, 'folder');
  return extractUnifiedVoicesFromLoadedSet(loaded);
}

export async function exportUnifiedVoiceItem(
  item: UnifiedExtractorItem,
  dialogTitle: string = 'Export Voice .WAV'
): Promise<{ fileName: string; nativeShared: boolean }> {
  return exportExtractedWavFile(item.wavSample, dialogTitle);
}

export async function batchSaveUnifiedVoiceItems(
  items: UnifiedExtractorItem[],
  onProgress?: (current: number, total: number, fileName: string) => void
): Promise<BatchSaveWavResult> {
  return batchSaveExtractedWavFiles(
    items.map((item) => item.wavSample),
    onProgress
  );
}
