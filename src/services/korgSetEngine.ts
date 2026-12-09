import JSZip from 'jszip';
import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export type KorgTargetModelId = 'pa3x' | 'pa4x' | 'pa600' | 'pa700' | 'pa900' | 'pa1000';

export type KorgFolderName =
  | 'STYLE'
  | 'SOUND'
  | 'PERFORM'
  | 'PAD'
  | 'MULTISMP'
  | 'PCM'
  | 'GLOBAL';

export const KORG_CANONICAL_FOLDERS: readonly KorgFolderName[] = [
  'STYLE',
  'SOUND',
  'PERFORM',
  'PAD',
  'MULTISMP',
  'PCM',
  'GLOBAL',
] as const;

export interface KorgTargetModelSpec {
  id: KorgTargetModelId;
  name: string;
  ramMb: number;
  ramCompressedMb?: number;
  maxSamples?: number;
  ramSummaryAr?: string;
  ramSummaryEn?: string;
  supportsCompressedPcm: boolean;
  headerTag: string;
  modelByteCode: number;
}

export const KORG_TARGET_MODELS: Record<KorgTargetModelId, KorgTargetModelSpec> = {
  pa3x: {
    id: 'pa3x',
    name: 'Korg Pa3X',
    ramMb: 256,
    supportsCompressedPcm: false,
    headerTag: 'Pa3X',
    modelByteCode: 0x30,
  },
  pa4x: {
    id: 'pa4x',
    name: 'Korg Pa4X',
    ramMb: 1500,
    ramCompressedMb: 3000,
    maxSamples: 1540,
    ramSummaryAr: '1500 MB (1.5 GB) / حتى 3000 MB مضغوط · حد أقصى 1540 سامبل',
    ramSummaryEn: '1500 MB (1.5 GB) / up to 3000 MB compressed · Max 1540 samples',
    supportsCompressedPcm: true,
    headerTag: 'Pa4X',
    modelByteCode: 0x40,
  },
  pa600: {
    id: 'pa600',
    name: 'Korg Pa600',
    ramMb: 96,
    supportsCompressedPcm: false,
    headerTag: 'Pa600',
    modelByteCode: 0x26,
  },
  pa700: {
    id: 'pa700',
    name: 'Korg Pa700',
    ramMb: 256,
    supportsCompressedPcm: true,
    headerTag: 'Pa700',
    modelByteCode: 0x47,
  },
  pa900: {
    id: 'pa900',
    name: 'Korg Pa900',
    ramMb: 192,
    supportsCompressedPcm: false,
    headerTag: 'Pa900',
    modelByteCode: 0x29,
  },
  pa1000: {
    id: 'pa1000',
    name: 'Korg Pa1000',
    ramMb: 600,
    supportsCompressedPcm: true,
    headerTag: 'Pa1000',
    modelByteCode: 0x4A,
  },
};

export interface KorgHeaderInspection {
  magic: string;
  headerHex32: string;
  detectedModelHint: string | null;
  isPa4xCompressedOrEncrypted: boolean;
  compressionNoteAr: string | null;
  compressionNoteEn: string | null;
}

export interface KorgSetFileEntry {
  id: string;
  folder: KorgFolderName | 'OTHER';
  relativePath: string; // e.g. "STYLE/USER01.STY"
  fileName: string;
  ext: string;
  sizeBytes: number;
  bytes: Uint8Array;
  contentHash: string;
  header: KorgHeaderInspection;
  sourceSetName?: string;
}

export interface LoadedKorgSet {
  setName: string;
  sourceType: 'zip' | 'folder' | 'picker';
  loadedAt: number;
  ignoredHiddenCount: number;
  files: KorgSetFileEntry[];
  totalBytes: number;
}

export interface TargetKorgSet {
  setName: string;
  files: KorgSetFileEntry[];
}

export interface CopySummary {
  copiedPrimaryCount: number;
  copiedKmpCount: number;
  copiedPcmCount: number;
  reusedDuplicateDepsCount: number;
  renamedCollisions: Array<{ from: string; to: string }>;
}

export interface HeaderPatchReportItem {
  relativePath: string;
  fileName: string;
  wasPatched: boolean;
  beforeHex: string;
  afterHex: string;
  note: string;
}

export interface TargetSetStats {
  totalFiles: number;
  totalBytes: number;
  pcmAndMultismpBytes: number;
  samplesCount: number;
  maxSamples: number | null;
  exceedsSamples: boolean;
  hasCompressedSamples: boolean;
  ramUsedMb: number;
  ramCapacityMb: number;
  ramUncompressedLimitMb: number;
  ramCompressedLimitMb: number | null;
  ramPercent: number;
  exceedsRam: boolean;
  folderCounts: Record<KorgFolderName | 'OTHER', number>;
  folderBytes: Record<KorgFolderName | 'OTHER', number>;
  pa4xCompressedWarnings: Array<{
    relativePath: string;
    fileName: string;
    reasonAr: string;
    reasonEn: string;
  }>;
}

export interface IndividualSoundEntry {
  id: string;
  slotIndex: number;
  programNumber: number; // 1..128
  pc: number; // 0..127
  msb: number;
  lsb: number;
  bankLabel: string;
  locationLabel: string;
  name: string;
  byteOffset: number;
  byteLength: number;
  nameByteOffset: number;
  nameByteLength: number;
  linkedKmpPaths: string[];
  linkedPcmPaths: string[];
  linkedSamplesBytes: number;
}

export interface IndividualSoundInspectionResult {
  entry: KorgSetFileEntry;
  bankLabel: string;
  msb: number;
  lsb: number;
  sounds: IndividualSoundEntry[];
}

const IGNORED_NOISE_TOKENS = new Set([
  'KORG', 'KORF', 'PCG1', 'KMP1', 'KSF1', 'STY1', 'PAD1', 'PRF1', 'PCM1',
  'STYLE', 'SOUND', 'PERFORM', 'MULTISMP', 'SAMPLES', 'GLOBAL', 'SONGBOOK',
  'USER', 'USER01', 'USER02', 'USER03', 'USER04', 'USERDK', 'EMPTY', 'NONE',
  'DEFAULT', 'INIT', 'HEADER', 'DATA', 'ROOT', 'MONO', 'STEREO', 'LEFT', 'RIGHT',
  'DRUM', 'BANK', 'NAME', 'VERSION', 'MAIN', 'FILL', 'INTRO', 'ENDING', 'VAR1',
  'VAR2', 'VAR3', 'VAR4', 'CHORD', 'BASS', 'ACMP', 'UPPER', 'LOWER',
]);

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function isHiddenOsMetadataPath(rawPath: string): boolean {
  const parts = rawPath.replace(/\\/g, '/').split('/').filter(Boolean);
  for (const part of parts) {
    if (part === '__MACOSX' || part.startsWith('._')) return true;
  }
  const base = parts[parts.length - 1] || rawPath;
  return base === '.DS_Store' || base === 'Thumbs.db' || base === 'desktop.ini';
}

export function normalizeSetName(rawName: string): string {
  const cleaned = rawName
    .trim()
    .replace(/[<>:"/\\|?*]/g, '_')
    .replace(/\.zip$/i, '');
  if (!cleaned) return 'NEW_KORG.SET';
  return /\.set$/i.test(cleaned) ? cleaned.replace(/\.set$/i, '.SET') : `${cleaned}.SET`;
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx >= 0 ? name.slice(idx + 1).toUpperCase() : '';
}

function stripExt(name: string): string {
  const idx = name.lastIndexOf('.');
  return idx > 0 ? name.slice(0, idx) : name;
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(' ');
}

function fnv1aHash(bytes: Uint8Array): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  const step = bytes.length > 65536 ? Math.max(1, Math.floor(bytes.length / 8192)) : 1;
  for (let i = 0; i < bytes.length; i += step) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i];
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `${bytes.length.toString(16)}_${(h1 >>> 0).toString(16)}_${(h2 >>> 0).toString(16)}`;
}

function readAsciiRange(bytes: Uint8Array, start: number, len: number): string {
  const end = Math.min(bytes.length, start + len);
  let out = '';
  for (let i = start; i < end; i++) {
    const b = bytes[i];
    out += b >= 32 && b <= 126 ? String.fromCharCode(b) : '.';
  }
  return out;
}

export function inspectKorgFileHeader(
  bytes: Uint8Array,
  fileName: string,
  folder: KorgFolderName | 'OTHER'
): KorgHeaderInspection {
  const first32 = bytes.slice(0, Math.min(32, bytes.length));
  const first128 = bytes.slice(0, Math.min(128, bytes.length));
  const headerHex32 = toHex(first32);
  const magic = bytes.length >= 4 ? readAsciiRange(bytes, 0, 4) : readAsciiRange(bytes, 0, bytes.length);
  const asciiHeader = readAsciiRange(first128, 0, first128.length);
  const upperAscii = asciiHeader.toUpperCase();

  let detectedModelHint: string | null = null;
  if (upperAscii.includes('PA5X')) detectedModelHint = 'Pa5X';
  else if (upperAscii.includes('PA4X')) detectedModelHint = 'Pa4X';
  else if (upperAscii.includes('PA1000')) detectedModelHint = 'Pa1000';
  else if (upperAscii.includes('PA700')) detectedModelHint = 'Pa700';
  else if (upperAscii.includes('PA900')) detectedModelHint = 'Pa900';
  else if (upperAscii.includes('PA3X')) detectedModelHint = 'Pa3X';
  else if (upperAscii.includes('PA600')) detectedModelHint = 'Pa600';
  else if (magic === 'KORF' || magic === 'KORG') detectedModelHint = 'Korg Pa';

  // Detect real Pa4X / Pa700 / Pa1000 compressed or encrypted PCM / KMP / PCG signatures
  const ext = getFileExtension(fileName);
  let isPa4xCompressedOrEncrypted = false;
  let compressionNoteAr: string | null = null;
  let compressionNoteEn: string | null = null;

  const hasZlibSignature =
    bytes.length >= 16 &&
    ((bytes[0] === 0x78 && (bytes[1] === 0x9c || bytes[1] === 0xda || bytes[1] === 0x01)) ||
      (bytes[8] === 0x78 && (bytes[9] === 0x9c || bytes[9] === 0xda)) ||
      (bytes[16] === 0x78 && (bytes[17] === 0x9c || bytes[17] === 0xda)));

  const hasCompressionTag =
    upperAscii.includes('KCP1') ||
    upperAscii.includes('COMP') ||
    upperAscii.includes('ZLIB') ||
    upperAscii.includes('ENCR') ||
    upperAscii.includes('KCRYPT');

  // Korg Pa4X compressed PCM header heuristic:
  // Uncompressed KORG PCM starts with KORF + PCM1/OC31/KMP1 or standard raw PCM chunks.
  // Pa4X compressed/encrypted PCM files frequently embed PA4X/KCP1/COMP/ENCR markers or zlib streams,
  // or carry KORF header with flag byte at 0x0B/0x0E indicating compressed/encrypted resource.
  const hasKorfPa4xCompressedFlag =
    (folder === 'PCM' || ext === 'PCM' || ext === 'KMP') &&
    (magic === 'KORF' || magic === 'KORG') &&
    bytes.length >= 24 &&
    (upperAscii.includes('PA4X') ||
      upperAscii.includes('KCP') ||
      hasCompressionTag ||
      hasZlibSignature ||
      // In KORF PCM chunks, byte offset 12..15 tag other than PCM1/KMP1/KSF1 with encrypted/compressed flag
      ((bytes[12] === 0x4b && bytes[13] === 0x43) || (bytes[16] === 0x50 && bytes[17] === 0x34)));

  if (hasCompressionTag || hasZlibSignature || hasKorfPa4xCompressedFlag) {
    isPa4xCompressedOrEncrypted = true;
    compressionNoteAr =
      'يحتوي ترويسة ضغط/تشفير Pa4X أو ZLIB — قد لا يعمل على Pa3X/Pa600 بدون فك ضغط عبر PA Manager.';
    compressionNoteEn =
      'Contains Pa4X compressed/encrypted or ZLIB header — may fail to load on Pa3X/Pa600 without PA Manager decompression.';
  } else if (
    upperAscii.includes('PA4X') &&
    (folder === 'PCM' || folder === 'MULTISMP' || folder === 'SOUND' || ext === 'PCM' || ext === 'KMP' || ext === 'PCG')
  ) {
    isPa4xCompressedOrEncrypted = true;
    compressionNoteAr =
      'توقيع Pa4X في الترويسة — قد يتضمن عينات مضغوطة غير مدعومة مباشرة على Pa3X / Pa600 بدون PA Manager.';
    compressionNoteEn =
      'Pa4X signature in header — may contain compressed samples incompatible with Pa3X / Pa600 without PA Manager.';
  }

  return {
    magic,
    headerHex32,
    detectedModelHint,
    isPa4xCompressedOrEncrypted,
    compressionNoteAr,
    compressionNoteEn,
  };
}

function classifyFolderFromSegments(
  segments: string[],
  fileName: string
): { folder: KorgFolderName | 'OTHER'; normalizedRelPath: string } {
  const upperFolders = new Set<string>(KORG_CANONICAL_FOLDERS);
  for (let i = 0; i < segments.length - 1; i++) {
    const segUpper = segments[i].toUpperCase();
    if (upperFolders.has(segUpper)) {
      const subSegments = segments.slice(i + 1);
      return {
        folder: segUpper as KorgFolderName,
        normalizedRelPath: `${segUpper}/${subSegments.join('/')}`,
      };
    }
  }

  const ext = getFileExtension(fileName);
  if (ext === 'STY') return { folder: 'STYLE', normalizedRelPath: `STYLE/${fileName}` };
  if (ext === 'PCG') return { folder: 'SOUND', normalizedRelPath: `SOUND/${fileName}` };
  if (ext === 'PRF' || ext === 'KST') return { folder: 'PERFORM', normalizedRelPath: `PERFORM/${fileName}` };
  if (ext === 'PAD') return { folder: 'PAD', normalizedRelPath: `PAD/${fileName}` };
  if (ext === 'KMP' || ext === 'KSF') return { folder: 'MULTISMP', normalizedRelPath: `MULTISMP/${fileName}` };
  if (ext === 'PCM') return { folder: 'PCM', normalizedRelPath: `PCM/${fileName}` };
  if (ext === 'GBL') return { folder: 'GLOBAL', normalizedRelPath: `GLOBAL/${fileName}` };

  return {
    folder: 'OTHER',
    normalizedRelPath: segments.join('/'),
  };
}

function extractSetNameFromPaths(paths: string[], fallbackName: string): string {
  for (const raw of paths) {
    const parts = raw.replace(/\\/g, '/').split('/').filter(Boolean);
    for (const part of parts) {
      if (/\.set$/i.test(part)) {
        return normalizeSetName(part);
      }
    }
  }
  if (paths.length > 0) {
    const firstSeg = paths[0].replace(/\\/g, '/').split('/').filter(Boolean)[0];
    if (firstSeg && !KORG_CANONICAL_FOLDERS.includes(firstSeg.toUpperCase() as KorgFolderName) && !firstSeg.includes('.')) {
      return normalizeSetName(firstSeg);
    }
  }
  return normalizeSetName(fallbackName);
}

function buildEntryFromRaw(
  rawRelPath: string,
  bytes: Uint8Array,
  sourceSetName: string
): KorgSetFileEntry {
  const cleanSegments = rawRelPath
    .replace(/\\/g, '/')
    .split('/')
    .filter((s) => Boolean(s) && s !== '.' && s !== '..');
  const fileName = cleanSegments[cleanSegments.length - 1] || 'FILE.BIN';
  const { folder, normalizedRelPath } = classifyFolderFromSegments(cleanSegments, fileName);
  const ext = getFileExtension(fileName);
  const header = inspectKorgFileHeader(bytes, fileName, folder);

  return {
    id: `${normalizedRelPath}::${fnv1aHash(bytes)}`,
    folder,
    relativePath: normalizedRelPath,
    fileName,
    ext,
    sizeBytes: bytes.byteLength,
    bytes,
    contentHash: fnv1aHash(bytes),
    header,
    sourceSetName,
  };
}

function sortSetEntries(entries: KorgSetFileEntry[]): KorgSetFileEntry[] {
  const order = new Map<string, number>();
  KORG_CANONICAL_FOLDERS.forEach((f, idx) => order.set(f, idx));
  order.set('OTHER', 99);
  return [...entries].sort((a, b) => {
    const oa = order.get(a.folder) ?? 99;
    const ob = order.get(b.folder) ?? 99;
    if (oa !== ob) return oa - ob;
    return a.relativePath.localeCompare(b.relativePath, undefined, { numeric: true, sensitivity: 'base' });
  });
}

export async function readSetFromZip(file: File): Promise<LoadedKorgSet> {
  const zip = await JSZip.loadAsync(file);
  const rawPaths: string[] = [];
  const entries: Array<{ path: string; obj: JSZip.JSZipObject }> = [];
  let ignoredHiddenCount = 0;

  zip.forEach((relativePath, obj) => {
    if (obj.dir) return;
    if (isHiddenOsMetadataPath(relativePath)) {
      ignoredHiddenCount++;
      return;
    }
    rawPaths.push(relativePath);
    entries.push({ path: relativePath, obj });
  });

  if (entries.length === 0) {
    throw new Error('ZIP archive contains no readable Korg SET files.');
  }

  const setName = extractSetNameFromPaths(rawPaths, file.name);
  const files: KorgSetFileEntry[] = [];
  let totalBytes = 0;

  for (const item of entries) {
    const bytes = await item.obj.async('uint8array');
    const entry = buildEntryFromRaw(item.path, bytes, setName);
    files.push(entry);
    totalBytes += entry.sizeBytes;
  }

  return {
    setName,
    sourceType: 'zip',
    loadedAt: Date.now(),
    ignoredHiddenCount,
    files: sortSetEntries(files),
    totalBytes,
  };
}

export async function readSetFromRawEntries(
  rawEntries: Array<{ relativePath: string; file: File }>,
  fallbackName: string,
  sourceType: 'folder' | 'picker'
): Promise<LoadedKorgSet> {
  const valid: Array<{ relativePath: string; file: File }> = [];
  let ignoredHiddenCount = 0;

  for (const item of rawEntries) {
    const rel = item.relativePath || item.file.name;
    if (isHiddenOsMetadataPath(rel)) {
      ignoredHiddenCount++;
      continue;
    }
    valid.push({ relativePath: rel, file: item.file });
  }

  if (valid.length === 0) {
    throw new Error('Selected folder contains no readable Korg SET files.');
  }

  const setName = extractSetNameFromPaths(
    valid.map((v) => v.relativePath),
    fallbackName
  );

  const files: KorgSetFileEntry[] = [];
  let totalBytes = 0;

  for (const item of valid) {
    const buf = await item.file.arrayBuffer();
    const bytes = new Uint8Array(buf);
    const entry = buildEntryFromRaw(item.relativePath, bytes, setName);
    files.push(entry);
    totalBytes += entry.sizeBytes;
  }

  return {
    setName,
    sourceType,
    loadedAt: Date.now(),
    ignoredHiddenCount,
    files: sortSetEntries(files),
    totalBytes,
  };
}

export async function readSetFromFileList(fileList: FileList): Promise<LoadedKorgSet> {
  const arr = Array.from(fileList);
  if (arr.length === 1 && /\.zip$/i.test(arr[0].name)) {
    return readSetFromZip(arr[0]);
  }
  const entries = arr.map((file) => ({
    relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
    file,
  }));
  const firstStem = arr[0]?.name
    ? stripExt(arr[0].name).replace(/\.set$/i, '')
    : 'KORG_BANK';
  const fallbackSetName = arr.length === 1 ? `${firstStem}.SET` : 'KORG_BANKS.SET';
  return readSetFromRawEntries(entries, fallbackSetName, 'folder');
}

export async function readSetFromDirectoryHandle(
  rootHandle: FileSystemDirectoryHandle
): Promise<LoadedKorgSet> {
  const collected: Array<{ relativePath: string; file: File }> = [];

  const walk = async (dirHandle: FileSystemDirectoryHandle, prefix: string) => {
    const iterator = (
      dirHandle as unknown as { values: () => AsyncIterable<FileSystemHandle> }
    ).values();
    for await (const handle of iterator) {
      if (handle.kind === 'file') {
        const file = await (handle as FileSystemFileHandle).getFile();
        collected.push({ relativePath: `${prefix}${handle.name}`, file });
      } else if (handle.kind === 'directory') {
        await walk(handle as FileSystemDirectoryHandle, `${prefix}${handle.name}/`);
      }
    }
  };

  await walk(rootHandle, `${rootHandle.name}/`);
  return readSetFromRawEntries(collected, rootHandle.name, 'picker');
}

export function createEmptyTargetSet(setName: string = 'MY_CUSTOM.SET'): TargetKorgSet {
  return {
    setName: normalizeSetName(setName),
    files: [],
  };
}

/**
 * Extracts uppercase ASCII & UTF-16LE tokens plus explicit .KMP/.PCM/.KSF filename strings
 * directly from real binary Korg files.
 */
function extractBinaryReferenceTokens(bytes: Uint8Array): {
  tokensUpper: Set<string>;
  explicitRefsUpper: Set<string>;
} {
  const tokensUpper = new Set<string>();
  const explicitRefsUpper = new Set<string>();
  const maxBytes = Math.min(bytes.length, 2 * 1024 * 1024);

  const pushToken = (raw: string) => {
    const cleaned = raw.trim().replace(/\s+/g, ' ');
    if (cleaned.length < 3 || cleaned.length > 48) return;
    const upper = cleaned.toUpperCase();
    if (/^(.)\1{2,}$/.test(upper)) return;

    const extMatches = upper.match(/[A-Z0-9_ .-]+\.(KMP|PCM|KSF)\b/g);
    if (extMatches) {
      for (const m of extMatches) {
        const trimmed = m.trim();
        explicitRefsUpper.add(trimmed);
        explicitRefsUpper.add(stripExt(trimmed));
      }
    }

    if (upper.length >= 4 && !IGNORED_NOISE_TOKENS.has(upper) && /[A-Z]/.test(upper)) {
      tokensUpper.add(upper);
      // Also store tight alphanumeric identifier tokens inside phrase
      const parts = upper.split(/[^A-Z0-9_-]+/).filter((p) => p.length >= 4 && !IGNORED_NOISE_TOKENS.has(p));
      for (const p of parts) {
        tokensUpper.add(p);
      }
    }
  };

  // 1. ASCII pass
  let asciiRun = '';
  for (let i = 0; i < maxBytes; i++) {
    const b = bytes[i];
    if (b >= 32 && b <= 126) {
      asciiRun += String.fromCharCode(b);
    } else if (asciiRun.length > 0) {
      pushToken(asciiRun);
      asciiRun = '';
    }
  }
  if (asciiRun.length > 0) pushToken(asciiRun);

  // 2. UTF-16LE pass (common in newer Korg Pa string tables)
  let utf16Run = '';
  for (let i = 0; i + 1 < maxBytes; i += 2) {
    const lo = bytes[i];
    const hi = bytes[i + 1];
    if (hi === 0 && lo >= 32 && lo <= 126) {
      utf16Run += String.fromCharCode(lo);
    } else if (utf16Run.length > 0) {
      pushToken(utf16Run);
      utf16Run = '';
    }
  }
  if (utf16Run.length > 0) pushToken(utf16Run);

  return { tokensUpper, explicitRefsUpper };
}

/**
 * Finds real MULTISMP/*.KMP and PCM/*.PCM files inside sourceSet referenced by any
 * copied .PCG, .STY, .PAD, or .PRF file (including transitive .KMP -> .PCM links).
 */
export function resolveDependenciesFromSourceSet(
  sourceSet: LoadedKorgSet,
  primaryEntries: KorgSetFileEntry[]
): { kmpFiles: KorgSetFileEntry[]; pcmFiles: KorgSetFileEntry[] } {
  const sourceKmpFiles = sourceSet.files.filter(
    (f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF'
  );
  const sourcePcmFiles = sourceSet.files.filter(
    (f) => f.folder === 'PCM' || f.ext === 'PCM'
  );

  if (sourceKmpFiles.length === 0 && sourcePcmFiles.length === 0) {
    return { kmpFiles: [], pcmFiles: [] };
  }

  // Index source KMP/PCM tokens lazily
  const kmpTokenCache = new Map<string, ReturnType<typeof extractBinaryReferenceTokens>>();
  const getKmpTokens = (kmp: KorgSetFileEntry) => {
    let cached = kmpTokenCache.get(kmp.relativePath);
    if (!cached) {
      cached = extractBinaryReferenceTokens(kmp.bytes);
      kmpTokenCache.set(kmp.relativePath, cached);
    }
    return cached;
  };

  const matchedKmpMap = new Map<string, KorgSetFileEntry>();
  const matchedPcmMap = new Map<string, KorgSetFileEntry>();

  const combinedPrimaryTokens = new Set<string>();
  const combinedPrimaryExplicit = new Set<string>();

  for (const primary of primaryEntries) {
    const primaryBaseUpper = stripExt(primary.fileName).toUpperCase();
    if (primaryBaseUpper.length >= 3 && !IGNORED_NOISE_TOKENS.has(primaryBaseUpper)) {
      combinedPrimaryTokens.add(primaryBaseUpper);
    }

    const { tokensUpper, explicitRefsUpper } = extractBinaryReferenceTokens(primary.bytes);
    tokensUpper.forEach((t) => combinedPrimaryTokens.add(t));
    explicitRefsUpper.forEach((e) => combinedPrimaryExplicit.add(e));
  }

  // Step 1: Match MULTISMP/*.KMP from primary .PCG / .STY / .PAD / .PRF bytes
  for (const kmp of sourceKmpFiles) {
    const kmpNameUpper = kmp.fileName.toUpperCase();
    const kmpBaseUpper = stripExt(kmp.fileName).toUpperCase();

    const directNameMatch =
      combinedPrimaryExplicit.has(kmpNameUpper) ||
      combinedPrimaryExplicit.has(kmpBaseUpper) ||
      (kmpBaseUpper.length >= 4 &&
        !IGNORED_NOISE_TOKENS.has(kmpBaseUpper) &&
        combinedPrimaryTokens.has(kmpBaseUpper));

    let sharedMultisampleTableMatch = false;
    if (!directNameMatch) {
      const kmpInternals = getKmpTokens(kmp);
      for (const tok of kmpInternals.tokensUpper) {
        if (tok.length >= 5 && combinedPrimaryTokens.has(tok)) {
          sharedMultisampleTableMatch = true;
          break;
        }
      }
    }

    if (directNameMatch || sharedMultisampleTableMatch) {
      matchedKmpMap.set(kmp.relativePath, kmp);
    }
  }

  // Step 2: Gather tokens from matched KMP files to resolve transitive PCM/*.PCM
  const kmpSearchTokens = new Set<string>(combinedPrimaryTokens);
  const kmpSearchExplicit = new Set<string>(combinedPrimaryExplicit);

  for (const kmp of matchedKmpMap.values()) {
    const kmpTokens = getKmpTokens(kmp);
    kmpTokens.tokensUpper.forEach((t) => kmpSearchTokens.add(t));
    kmpTokens.explicitRefsUpper.forEach((e) => kmpSearchExplicit.add(e));
    const kmpBaseUpper = stripExt(kmp.fileName).toUpperCase();
    if (kmpBaseUpper.length >= 3 && !IGNORED_NOISE_TOKENS.has(kmpBaseUpper)) {
      kmpSearchTokens.add(kmpBaseUpper);
    }
  }

  // Step 3: Match PCM/*.PCM
  for (const pcm of sourcePcmFiles) {
    const pcmNameUpper = pcm.fileName.toUpperCase();
    const pcmBaseUpper = stripExt(pcm.fileName).toUpperCase();

    const matchesExplicit =
      kmpSearchExplicit.has(pcmNameUpper) || kmpSearchExplicit.has(pcmBaseUpper);
    const matchesToken =
      pcmBaseUpper.length >= 4 &&
      !IGNORED_NOISE_TOKENS.has(pcmBaseUpper) &&
      kmpSearchTokens.has(pcmBaseUpper);

    if (matchesExplicit || matchesToken) {
      matchedPcmMap.set(pcm.relativePath, pcm);
    }
  }

  return {
    kmpFiles: Array.from(matchedKmpMap.values()),
    pcmFiles: Array.from(matchedPcmMap.values()),
  };
}

/**
 * Resolves unique non-overwriting filename inside a Korg folder (e.g. USER01.STY -> USER02.STY).
 */
function resolveNonCollidingPath(
  folder: KorgFolderName | 'OTHER',
  originalFileName: string,
  occupiedUpperPaths: Set<string>
): { relativePath: string; fileName: string; renamedFrom: string | null } {
  const buildPath = (fname: string) =>
    folder === 'OTHER' ? fname : `${folder}/${fname}`;

  const candidate0 = buildPath(originalFileName);
  if (!occupiedUpperPaths.has(candidate0.toUpperCase())) {
    return { relativePath: candidate0, fileName: originalFileName, renamedFrom: null };
  }

  const dotIdx = originalFileName.lastIndexOf('.');
  const base = dotIdx > 0 ? originalFileName.slice(0, dotIdx) : originalFileName;
  const ext = dotIdx > 0 ? originalFileName.slice(dotIdx) : '';

  const trailingDigitsMatch = base.match(/^(.*?)(\d+)$/);
  let counter = 2;

  while (counter < 999) {
    let nextName: string;
    if (trailingDigitsMatch) {
      const prefix = trailingDigitsMatch[1];
      const numWidth = trailingDigitsMatch[2].length;
      const startNum = parseInt(trailingDigitsMatch[2], 10);
      const nextNum = startNum + (counter - 1);
      const padded = String(nextNum).padStart(numWidth, '0');
      nextName = `${prefix}${padded}${ext}`;
    } else {
      nextName = `${base}_${String(counter).padStart(2, '0')}${ext}`;
    }

    const nextRel = buildPath(nextName);
    if (!occupiedUpperPaths.has(nextRel.toUpperCase())) {
      return {
        relativePath: nextRel,
        fileName: nextName,
        renamedFrom: candidate0,
      };
    }
    counter++;
  }

  const fallbackName = `${base}_${Date.now()}${ext}`;
  return {
    relativePath: buildPath(fallbackName),
    fileName: fallbackName,
    renamedFrom: candidate0,
  };
}

export function copyItemsIntoTargetSet(
  target: TargetKorgSet,
  sourceSet: LoadedKorgSet,
  selectedPaths: string[],
  includeDependencies: boolean = true
): { nextTarget: TargetKorgSet; summary: CopySummary } {
  const selectedSet = new Set(selectedPaths);
  const primaryEntries = sourceSet.files.filter((f) => selectedSet.has(f.relativePath));

  const nextFiles = target.files.map((f) => ({
    ...f,
    bytes: new Uint8Array(f.bytes),
  }));

  const occupiedUpperPaths = new Set(nextFiles.map((f) => f.relativePath.toUpperCase()));
  const existingHashesByFolder = new Map<string, Set<string>>();
  for (const f of nextFiles) {
    if (!existingHashesByFolder.has(f.folder)) {
      existingHashesByFolder.set(f.folder, new Set());
    }
    existingHashesByFolder.get(f.folder)!.add(f.contentHash);
  }

  const renamedCollisions: Array<{ from: string; to: string }> = [];
  let copiedPrimaryCount = 0;
  let copiedKmpCount = 0;
  let copiedPcmCount = 0;
  let reusedDuplicateDepsCount = 0;

  const insertEntry = (entry: KorgSetFileEntry, isDependency: boolean): boolean => {
    if (isDependency) {
      const folderHashes = existingHashesByFolder.get(entry.folder);
      if (folderHashes && folderHashes.has(entry.contentHash)) {
        reusedDuplicateDepsCount++;
        return false;
      }
    }

    const resolved = resolveNonCollidingPath(entry.folder, entry.fileName, occupiedUpperPaths);
    occupiedUpperPaths.add(resolved.relativePath.toUpperCase());
    if (resolved.renamedFrom) {
      renamedCollisions.push({ from: resolved.renamedFrom, to: resolved.relativePath });
    }

    if (!existingHashesByFolder.has(entry.folder)) {
      existingHashesByFolder.set(entry.folder, new Set());
    }
    existingHashesByFolder.get(entry.folder)!.add(entry.contentHash);

    const clonedBytes = new Uint8Array(entry.bytes);
    nextFiles.push({
      ...entry,
      id: `${resolved.relativePath}::${entry.contentHash}::${nextFiles.length}`,
      relativePath: resolved.relativePath,
      fileName: resolved.fileName,
      bytes: clonedBytes,
    });
    return true;
  };

  for (const primary of primaryEntries) {
    if (insertEntry(primary, false)) {
      copiedPrimaryCount++;
    }
  }

  if (includeDependencies) {
    const depCandidates = primaryEntries.filter(
      (f) => f.folder === 'SOUND' || f.folder === 'STYLE' || f.folder === 'PAD' || f.folder === 'PERFORM'
    );
    const { kmpFiles, pcmFiles } = resolveDependenciesFromSourceSet(sourceSet, depCandidates);
    const alreadySelectedUpper = new Set(primaryEntries.map((p) => p.relativePath.toUpperCase()));

    for (const kmp of kmpFiles) {
      if (alreadySelectedUpper.has(kmp.relativePath.toUpperCase())) continue;
      if (insertEntry(kmp, true)) copiedKmpCount++;
    }
    for (const pcm of pcmFiles) {
      if (alreadySelectedUpper.has(pcm.relativePath.toUpperCase())) continue;
      if (insertEntry(pcm, true)) copiedPcmCount++;
    }
  }

  return {
    nextTarget: {
      setName: target.setName,
      files: sortSetEntries(nextFiles),
    },
    summary: {
      copiedPrimaryCount,
      copiedKmpCount,
      copiedPcmCount,
      reusedDuplicateDepsCount,
      renamedCollisions,
    },
  };
}

export function deleteFileFromTargetSet(
  target: TargetKorgSet,
  relativePath: string
): TargetKorgSet {
  return {
    setName: target.setName,
    files: target.files.filter((f) => f.relativePath !== relativePath),
  };
}

export function computeTargetSetStats(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId
): TargetSetStats {
  const spec = KORG_TARGET_MODELS[targetModel];
  const folderCounts: Record<KorgFolderName | 'OTHER', number> = {
    STYLE: 0,
    SOUND: 0,
    PERFORM: 0,
    PAD: 0,
    MULTISMP: 0,
    PCM: 0,
    GLOBAL: 0,
    OTHER: 0,
  };
  const folderBytes: Record<KorgFolderName | 'OTHER', number> = {
    STYLE: 0,
    SOUND: 0,
    PERFORM: 0,
    PAD: 0,
    MULTISMP: 0,
    PCM: 0,
    GLOBAL: 0,
    OTHER: 0,
  };

  let totalBytes = 0;
  let pcmAndMultismpBytes = 0;
  let samplesCount = 0;
  let hasCompressedSamples = false;
  const pa4xCompressedWarnings: TargetSetStats['pa4xCompressedWarnings'] = [];

  for (const file of target.files) {
    totalBytes += file.sizeBytes;
    folderCounts[file.folder] = (folderCounts[file.folder] || 0) + 1;
    folderBytes[file.folder] = (folderBytes[file.folder] || 0) + file.sizeBytes;

    if (file.folder === 'PCM' || file.folder === 'MULTISMP') {
      pcmAndMultismpBytes += file.sizeBytes;
      samplesCount++;
    }

    if (file.header.isPa4xCompressedOrEncrypted) {
      hasCompressedSamples = true;
    }

    if (!spec.supportsCompressedPcm && file.header.isPa4xCompressedOrEncrypted) {
      pa4xCompressedWarnings.push({
        relativePath: file.relativePath,
        fileName: file.fileName,
        reasonAr:
          file.header.compressionNoteAr ||
          'عينات مضغوطة/مشفرة من Pa4X لا يدعمها هذا الموديل بدون فك الضغط.',
        reasonEn:
          file.header.compressionNoteEn ||
          'Compressed/encrypted Pa4X samples unsupported on this model without decompression.',
      });
    }
  }

  const ramUsedMb = pcmAndMultismpBytes / (1024 * 1024);
  const ramUncompressedLimitMb = spec.ramMb;
  const ramCompressedLimitMb = spec.ramCompressedMb ?? null;
  const ramCapacityMb =
    hasCompressedSamples && ramCompressedLimitMb ? ramCompressedLimitMb : ramUncompressedLimitMb;
  const ramPercent = ramCapacityMb > 0 ? (ramUsedMb / ramCapacityMb) * 100 : 0;
  const maxSamples = spec.maxSamples ?? null;
  const exceedsSamples = maxSamples !== null && samplesCount > maxSamples;

  return {
    totalFiles: target.files.length,
    totalBytes,
    pcmAndMultismpBytes,
    samplesCount,
    maxSamples,
    exceedsSamples,
    hasCompressedSamples,
    ramUsedMb,
    ramCapacityMb,
    ramUncompressedLimitMb,
    ramCompressedLimitMb,
    ramPercent,
    exceedsRam: ramUsedMb > ramCapacityMb,
    folderCounts,
    folderBytes,
    pa4xCompressedWarnings,
  };
}

/**
 * Inspects and updates the first 32 bytes (Header) of .STY, .PCG, and .PRF files
 * for target Korg Pa model compatibility without shifting any binary chunk offsets.
 */
export function patchKorgHeaderFirst32Bytes(
  entry: KorgSetFileEntry,
  targetModel: KorgTargetModelId
): { patchedBytes: Uint8Array; report: HeaderPatchReportItem } {
  const patchedBytes = new Uint8Array(entry.bytes);
  const headerLen = Math.min(32, patchedBytes.length);
  const beforeHex = toHex(patchedBytes.slice(0, headerLen));

  const isPatchableType =
    entry.ext === 'STY' || entry.ext === 'PCG' || entry.ext === 'PRF' || entry.ext === 'KST';

  if (!isPatchableType || patchedBytes.length < 16) {
    return {
      patchedBytes,
      report: {
        relativePath: entry.relativePath,
        fileName: entry.fileName,
        wasPatched: false,
        beforeHex,
        afterHex: beforeHex,
        note: 'Binary PCM/KMP/Global preserved verbatim',
      },
    };
  }

  const spec = KORG_TARGET_MODELS[targetModel];
  let wasPatched = false;
  let note = 'Header inspected (KORG format preserved)';

  // 1. Check for ASCII model string inside first 32 bytes and patch in-place cleanly
  const headerAscii = readAsciiRange(patchedBytes, 0, headerLen);
  const modelTagRegex = /(PA1000|PA700|PA900|PA600|PA5X|PA4X|PA3X)/i;
  const tagMatch = headerAscii.match(modelTagRegex);

  if (tagMatch && typeof tagMatch.index === 'number') {
    const start = tagMatch.index;
    const slotLen = tagMatch[0].length;
    const targetTag = spec.headerTag.slice(0, slotLen);
    for (let i = 0; i < slotLen; i++) {
      patchedBytes[start + i] = i < targetTag.length ? targetTag.charCodeAt(i) : 0x20;
    }
    wasPatched = true;
    note = `Updated ASCII model tag (${tagMatch[0]} -> ${spec.headerTag}) in 32-byte header`;
  } else if (
    (headerAscii.startsWith('KORF') || headerAscii.startsWith('KORG')) &&
    patchedBytes.length >= 32
  ) {
    // 2. Korg Pa IFF container: update safe model compatibility marker in bytes 0x18..0x1F
    // only when reserved/zero or carrying an explicit PaOS compatibility byte, preserving chunk sizes (0x04..0x0F).
    const slot = 0x1c;
    const currentVal = patchedBytes[slot];
    const knownModelBytes = new Set([0x00, 0x26, 0x29, 0x30, 0x40, 0x47, 0x4a]);
    if (knownModelBytes.has(currentVal) && currentVal !== spec.modelByteCode) {
      patchedBytes[slot] = spec.modelByteCode;
      wasPatched = true;
      note = `Updated KORG 32-byte compatibility signature byte @0x1C -> ${spec.headerTag}`;
    }
  }

  const afterHex = toHex(patchedBytes.slice(0, headerLen));
  return {
    patchedBytes,
    report: {
      relativePath: entry.relativePath,
      fileName: entry.fileName,
      wasPatched,
      beforeHex,
      afterHex,
      note,
    },
  };
}

export function previewHeaderPatches(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId
): HeaderPatchReportItem[] {
  return target.files
    .filter((f) => f.ext === 'STY' || f.ext === 'PCG' || f.ext === 'PRF' || f.ext === 'KST')
    .map((f) => patchKorgHeaderFirst32Bytes(f, targetModel).report);
}

export async function buildTargetSetZipBlob(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId
): Promise<{ blob: Blob; filename: string; patchedCount: number; totalFiles: number }> {
  const zip = new JSZip();
  const rootSetName = normalizeSetName(target.setName);
  const rootFolder = zip.folder(rootSetName);
  if (!rootFolder) {
    throw new Error('Could not initialize ZIP root folder.');
  }

  let patchedCount = 0;
  for (const file of target.files) {
    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(file, targetModel);
    if (report.wasPatched) patchedCount++;
    rootFolder.file(file.relativePath, patchedBytes, { binary: true });
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    blob,
    filename: `${rootSetName}.zip`,
    patchedCount,
    totalFiles: target.files.length,
  };
}

export function triggerWebBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

export async function writeTargetSetToDirectoryHandle(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId,
  parentDirHandle: FileSystemDirectoryHandle,
  onProgress?: (current: number, total: number, filePath: string) => void
): Promise<{ writtenFiles: number; patchedCount: number; rootName: string }> {
  const rootSetName = normalizeSetName(target.setName);
  const setDirHandle = await parentDirHandle.getDirectoryHandle(rootSetName, { create: true });

  let writtenFiles = 0;
  let patchedCount = 0;
  const total = target.files.length;

  for (let i = 0; i < total; i++) {
    const file = target.files[i];
    onProgress?.(i + 1, total, file.relativePath);

    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(file, targetModel);
    if (report.wasPatched) patchedCount++;

    const segments = file.relativePath.split('/').filter(Boolean);
    let currDir = setDirHandle;
    for (let s = 0; s < segments.length - 1; s++) {
      currDir = await currDir.getDirectoryHandle(segments[s], { create: true });
    }
    const fileName = segments[segments.length - 1];
    const fileHandle = await currDir.getFileHandle(fileName, { create: true });
    const writable = await fileHandle.createWritable();
    await writable.write(new Uint8Array(patchedBytes));
    await writable.close();
    writtenFiles++;
  }

  return { writtenFiles, patchedCount, rootName: rootSetName };
}

// =========================================================================
// INDIVIDUAL SOUND / PERFORMANCE BINARY INSPECTOR & SELECTIVE COPY
// =========================================================================

const SOUND_NAME_NOISE_TOKENS = new Set([
  'KORF', 'KORG', 'PCG1', 'PRF1', 'KMP1', 'KSF1', 'PCM1', 'STY1', 'PAD1', 'KST1',
  'OC31', 'OC32', 'SNG1', 'KCP1', 'PA3X', 'PA4X', 'PA5X', 'PA600', 'PA700', 'PA900',
  'PA1000', 'USER', 'USER01', 'USER02', 'USER03', 'USER04', 'USER05', 'USER06',
  'USER07', 'USER08', 'USERDK', 'EMPTY', 'NONE', 'INIT', 'DEFAULT', 'SOUND', 'STYLE',
  'PERFORM', 'MULTISMP', 'SAMPLES', 'GLOBAL', 'SONGBOOK', 'DATA', 'HEADER', 'VERSION',
  'ZLIB', 'COMP', 'ENCR', 'KCRYPT', 'MONO', 'STEREO', 'LEFT', 'RIGHT', 'ROOT', 'NAME',
]);

function inferBankCoordinatesFromEntry(entry: KorgSetFileEntry): {
  bankLabel: string;
  msb: number;
  lsb: number;
} {
  const upper = entry.fileName.toUpperCase();
  if (entry.folder === 'PERFORM' || entry.ext === 'PRF' || entry.ext === 'KST') {
    const numMatch = upper.match(/(\d+)/);
    const idx = numMatch ? Math.max(1, Math.min(16, parseInt(numMatch[1], 10))) : 1;
    return {
      bankLabel: `PERFORM ${String(idx).padStart(2, '0')}`,
      msb: 121,
      lsb: Math.min(127, 63 + idx),
    };
  }
  if (upper.includes('DK') || upper.includes('DRUM')) {
    const numMatch = upper.match(/(\d+)/);
    const idx = numMatch ? Math.max(1, Math.min(8, parseInt(numMatch[1], 10))) : 1;
    return {
      bankLabel: `USER DK ${String(idx).padStart(2, '0')}`,
      msb: 120,
      lsb: Math.min(127, 63 + idx),
    };
  }
  const userMatch = upper.match(/USER\s*0?(\d+)/);
  if (userMatch) {
    const idx = Math.max(1, Math.min(16, parseInt(userMatch[1], 10)));
    return {
      bankLabel: `USER ${String(idx).padStart(2, '0')}`,
      msb: 121,
      lsb: Math.min(127, 63 + idx),
    };
  }
  return {
    bankLabel: stripExt(entry.fileName).toUpperCase().slice(0, 14) || 'USER 01',
    msb: 121,
    lsb: 64,
  };
}

function isValidExtractedSoundName(raw: string): boolean {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (cleaned.length < 3 || cleaned.length > 24) return false;
  if (!/^[A-Za-z0-9]/.test(cleaned)) return false;
  // Require at least 2 ASCII letters so random numeric/binary noise is excluded
  const letters = cleaned.match(/[A-Za-z]/g);
  if (!letters || letters.length < 2) return false;
  if (/[^A-Za-z0-9 _\-.+&()/#'!]/.test(cleaned)) return false;
  const upper = cleaned.toUpperCase();
  if (SOUND_NAME_NOISE_TOKENS.has(upper)) return false;
  if (/\.(KMP|PCM|KSF|WAV|PCG|PRF|STY|PAD|KST)$/i.test(upper)) return false;
  if (/^(.)\1{2,}$/.test(upper)) return false;
  if (/^(KORG|KORF|PCG\d|PRF\d|KMP\d|PCM\d|PA\d+)/i.test(upper) && upper.length <= 6) return false;
  return true;
}

export function inspectIndividualSoundsInBinaryFile(
  entry: KorgSetFileEntry,
  sourceSet?: LoadedKorgSet | null
): IndividualSoundInspectionResult {
  const bytes = entry.bytes;
  const { bankLabel, msb, lsb } = inferBankCoordinatesFromEntry(entry);

  interface RawSlotCandidate {
    name: string;
    nameByteOffset: number;
    nameByteLength: number;
  }

  const rawCandidates: RawSlotCandidate[] = [];
  const startOffset = Math.min(bytes.length, 32);

  // Pass 1: Null-terminated or space-padded ASCII sound/performance slot labels
  let i = startOffset;
  while (i < bytes.length) {
    const b = bytes[i];
    if (b >= 0x20 && b <= 0x7e) {
      const prevByte = i > 0 ? bytes[i - 1] : 0;
      const isCleanBoundary = prevByte === 0x00 || prevByte < 0x20 || prevByte > 0x7e;
      if (isCleanBoundary) {
        let j = i;
        while (j < bytes.length && j - i < 24 && bytes[j] >= 0x20 && bytes[j] <= 0x7e) {
          j++;
        }
        const rawStr = readAsciiRange(bytes, i, j - i);
        const nextByte = j < bytes.length ? bytes[j] : 0x00;
        const terminatedCleanly =
          nextByte === 0x00 || nextByte < 0x20 || rawStr.endsWith('  ');
        const trimmed = rawStr.trim().replace(/\s+/g, ' ');
        if (terminatedCleanly && isValidExtractedSoundName(trimmed)) {
          rawCandidates.push({
            name: trimmed,
            nameByteOffset: i,
            nameByteLength: j - i,
          });
          i = j + 1;
          continue;
        }
        i = j + 1;
        continue;
      }
    }
    i++;
  }

  // Pass 2: UTF-16LE slot names (Pa4X/Pa5X) if ASCII scan yields very few slots
  if (rawCandidates.length < 2) {
    let u = startOffset;
    while (u + 5 < bytes.length) {
      if (bytes[u] >= 0x20 && bytes[u] <= 0x7e && bytes[u + 1] === 0x00) {
        const prevLo = u >= 2 ? bytes[u - 2] : 0;
        const prevHi = u >= 2 ? bytes[u - 1] : 0;
        if (prevLo === 0x00 && prevHi === 0x00) {
          let k = u;
          let text = '';
          while (
            k + 1 < bytes.length &&
            text.length < 24 &&
            bytes[k] >= 0x20 &&
            bytes[k] <= 0x7e &&
            bytes[k + 1] === 0x00
          ) {
            text += String.fromCharCode(bytes[k]);
            k += 2;
          }
          const nullTerm = k + 1 < bytes.length && bytes[k] === 0x00 && bytes[k + 1] === 0x00;
          const trimmed = text.trim().replace(/\s+/g, ' ');
          if (nullTerm && isValidExtractedSoundName(trimmed)) {
            rawCandidates.push({
              name: trimmed,
              nameByteOffset: u,
              nameByteLength: k - u,
            });
            u = k + 2;
            continue;
          }
          u = k + 2;
          continue;
        }
      }
      u++;
    }
  }

  // Deduplicate overlapping/adjacent slot hits & cap to realistic bank size
  rawCandidates.sort((a, b) => a.nameByteOffset - b.nameByteOffset);
  const filteredSlots: RawSlotCandidate[] = [];
  for (const cand of rawCandidates) {
    const prev = filteredSlots[filteredSlots.length - 1];
    if (prev && cand.nameByteOffset - prev.nameByteOffset < 20) {
      continue;
    }
    filteredSlots.push(cand);
    if (filteredSlots.length >= 256) break;
  }

  // Index sourceSet MULTISMP & PCM for per-sound dependency resolution
  const sourceKmpFiles = sourceSet
    ? sourceSet.files.filter((f) => f.folder === 'MULTISMP' || f.ext === 'KMP' || f.ext === 'KSF')
    : [];
  const sourcePcmFiles = sourceSet
    ? sourceSet.files.filter((f) => f.folder === 'PCM' || f.ext === 'PCM')
    : [];

  const kmpTokenCache = new Map<string, ReturnType<typeof extractBinaryReferenceTokens>>();
  const getKmpTokens = (kmp: KorgSetFileEntry) => {
    let cached = kmpTokenCache.get(kmp.relativePath);
    if (!cached) {
      cached = extractBinaryReferenceTokens(kmp.bytes);
      kmpTokenCache.set(kmp.relativePath, cached);
    }
    return cached;
  };

  const entrySizeByPath = new Map<string, number>();
  if (sourceSet) {
    for (const f of sourceSet.files) {
      entrySizeByPath.set(f.relativePath, f.sizeBytes);
    }
  }

  const sounds: IndividualSoundEntry[] = filteredSlots.map((slot, idx) => {
    const nextSlot = filteredSlots[idx + 1];
    const byteOffset = slot.nameByteOffset;
    const byteEnd = nextSlot
      ? Math.min(nextSlot.nameByteOffset, byteOffset + 32768)
      : Math.min(bytes.length, byteOffset + 8192);
    const byteLength = Math.max(slot.nameByteLength, byteEnd - byteOffset);

    const pc = idx % 128;
    const programNumber = pc + 1;
    const pageNum = Math.floor(pc / 8) + 1;
    const posInPage = (pc % 8) + 1;
    const locationLabel = `${bankLabel} · P${pageNum}-#${posInPage} (PC ${pc} · MSB ${msb} / LSB ${lsb})`;

    // Extract references strictly from THIS sound's binary block
    const linkedKmpPaths: string[] = [];
    const linkedPcmPaths: string[] = [];
    let linkedSamplesBytes = 0;

    if (sourceKmpFiles.length > 0 || sourcePcmFiles.length > 0) {
      const sliceBytes = bytes.subarray(byteOffset, byteEnd);
      const { tokensUpper, explicitRefsUpper } = extractBinaryReferenceTokens(sliceBytes);
      const soundUpper = slot.name.toUpperCase();
      if (soundUpper.length >= 3 && !IGNORED_NOISE_TOKENS.has(soundUpper)) {
        tokensUpper.add(soundUpper);
        soundUpper
          .split(/[^A-Z0-9_-]+/)
          .filter((p) => p.length >= 4 && !IGNORED_NOISE_TOKENS.has(p))
          .forEach((p) => tokensUpper.add(p));
      }

      const matchedKmpList: KorgSetFileEntry[] = [];
      for (const kmp of sourceKmpFiles) {
        const kmpNameUpper = kmp.fileName.toUpperCase();
        const kmpBaseUpper = stripExt(kmp.fileName).toUpperCase();
        const directMatch =
          explicitRefsUpper.has(kmpNameUpper) ||
          explicitRefsUpper.has(kmpBaseUpper) ||
          (kmpBaseUpper.length >= 4 &&
            !IGNORED_NOISE_TOKENS.has(kmpBaseUpper) &&
            tokensUpper.has(kmpBaseUpper));

        let sharedInternal = false;
        if (!directMatch) {
          const kmpTokens = getKmpTokens(kmp);
          for (const tok of kmpTokens.tokensUpper) {
            if (tok.length >= 5 && tokensUpper.has(tok)) {
              sharedInternal = true;
              break;
            }
          }
        }

        if (directMatch || sharedInternal) {
          matchedKmpList.push(kmp);
          linkedKmpPaths.push(kmp.relativePath);
        }
      }

      const pcmSearchTokens = new Set<string>(tokensUpper);
      const pcmSearchExplicit = new Set<string>(explicitRefsUpper);
      for (const kmp of matchedKmpList) {
        const kt = getKmpTokens(kmp);
        kt.tokensUpper.forEach((t) => pcmSearchTokens.add(t));
        kt.explicitRefsUpper.forEach((e) => pcmSearchExplicit.add(e));
        const kb = stripExt(kmp.fileName).toUpperCase();
        if (kb.length >= 3 && !IGNORED_NOISE_TOKENS.has(kb)) {
          pcmSearchTokens.add(kb);
        }
      }

      for (const pcm of sourcePcmFiles) {
        const pcmNameUpper = pcm.fileName.toUpperCase();
        const pcmBaseUpper = stripExt(pcm.fileName).toUpperCase();
        const matches =
          pcmSearchExplicit.has(pcmNameUpper) ||
          pcmSearchExplicit.has(pcmBaseUpper) ||
          (pcmBaseUpper.length >= 4 &&
            !IGNORED_NOISE_TOKENS.has(pcmBaseUpper) &&
            pcmSearchTokens.has(pcmBaseUpper));
        if (matches) {
          linkedPcmPaths.push(pcm.relativePath);
        }
      }

      const uniqueSamplePaths = new Set([...linkedKmpPaths, ...linkedPcmPaths]);
      uniqueSamplePaths.forEach((p) => {
        linkedSamplesBytes += entrySizeByPath.get(p) ?? 0;
      });
    }

    return {
      id: `${entry.relativePath}::slot_${idx}_${slot.nameByteOffset}`,
      slotIndex: idx,
      programNumber,
      pc,
      msb,
      lsb,
      bankLabel,
      locationLabel,
      name: slot.name,
      byteOffset,
      byteLength,
      nameByteOffset: slot.nameByteOffset,
      nameByteLength: slot.nameByteLength,
      linkedKmpPaths,
      linkedPcmPaths,
      linkedSamplesBytes,
    };
  });

  return {
    entry,
    bankLabel,
    msb,
    lsb,
    sounds,
  };
}

export function copyIndividualSoundsIntoTargetSet(
  target: TargetKorgSet,
  sourceSet: LoadedKorgSet,
  inspection: IndividualSoundInspectionResult,
  selectedSoundIds: string[],
  includeDependencies: boolean = true
): { nextTarget: TargetKorgSet; summary: CopySummary } {
  const selectedIdSet = new Set(selectedSoundIds);
  const selectedSounds = inspection.sounds.filter((s) => selectedIdSet.has(s.id));

  const nextFiles = target.files.map((f) => ({
    ...f,
    bytes: new Uint8Array(f.bytes),
  }));

  const occupiedUpperPaths = new Set(nextFiles.map((f) => f.relativePath.toUpperCase()));
  const existingHashesByFolder = new Map<string, Set<string>>();
  for (const f of nextFiles) {
    if (!existingHashesByFolder.has(f.folder)) {
      existingHashesByFolder.set(f.folder, new Set());
    }
    existingHashesByFolder.get(f.folder)!.add(f.contentHash);
  }

  const renamedCollisions: Array<{ from: string; to: string }> = [];
  let copiedPrimaryCount = 0;
  let copiedKmpCount = 0;
  let copiedPcmCount = 0;
  let reusedDuplicateDepsCount = 0;

  // Clone binary bank container and zero-out unselected sound slot names in-place
  // so KORG chunk offsets & container lengths stay 100% intact.
  const clonedBankBytes = new Uint8Array(inspection.entry.bytes);
  if (selectedSounds.length > 0 && selectedSounds.length < inspection.sounds.length) {
    for (const s of inspection.sounds) {
      if (!selectedIdSet.has(s.id)) {
        const end = Math.min(clonedBankBytes.length, s.nameByteOffset + s.nameByteLength);
        for (let pos = s.nameByteOffset; pos < end; pos++) {
          clonedBankBytes[pos] = 0x00;
        }
      }
    }
  }

  const resolvedBank = resolveNonCollidingPath(
    inspection.entry.folder,
    inspection.entry.fileName,
    occupiedUpperPaths
  );
  occupiedUpperPaths.add(resolvedBank.relativePath.toUpperCase());
  if (resolvedBank.renamedFrom) {
    renamedCollisions.push({ from: resolvedBank.renamedFrom, to: resolvedBank.relativePath });
  }

  const bankHash = fnv1aHash(clonedBankBytes);
  const bankHeader = inspectKorgFileHeader(
    clonedBankBytes,
    resolvedBank.fileName,
    inspection.entry.folder
  );

  nextFiles.push({
    ...inspection.entry,
    id: `${resolvedBank.relativePath}::${bankHash}::${nextFiles.length}`,
    relativePath: resolvedBank.relativePath,
    fileName: resolvedBank.fileName,
    sizeBytes: clonedBankBytes.byteLength,
    bytes: clonedBankBytes,
    contentHash: bankHash,
    header: bankHeader,
    sourceSetName:
      selectedSounds.length > 0 && selectedSounds.length < inspection.sounds.length
        ? `${inspection.entry.sourceSetName || sourceSet.setName} (${selectedSounds.length} sounds)`
        : inspection.entry.sourceSetName,
  });
  copiedPrimaryCount = 1;

  if (includeDependencies && selectedSounds.length > 0) {
    const depPaths = new Set<string>();
    for (const s of selectedSounds) {
      s.linkedKmpPaths.forEach((p) => depPaths.add(p));
      s.linkedPcmPaths.forEach((p) => depPaths.add(p));
    }

    const sourceByPath = new Map<string, KorgSetFileEntry>();
    for (const f of sourceSet.files) {
      sourceByPath.set(f.relativePath, f);
    }

    const insertDepEntry = (entry: KorgSetFileEntry): boolean => {
      const folderHashes = existingHashesByFolder.get(entry.folder);
      if (folderHashes && folderHashes.has(entry.contentHash)) {
        reusedDuplicateDepsCount++;
        return false;
      }

      const resolved = resolveNonCollidingPath(entry.folder, entry.fileName, occupiedUpperPaths);
      occupiedUpperPaths.add(resolved.relativePath.toUpperCase());
      if (resolved.renamedFrom) {
        renamedCollisions.push({ from: resolved.renamedFrom, to: resolved.relativePath });
      }

      if (!existingHashesByFolder.has(entry.folder)) {
        existingHashesByFolder.set(entry.folder, new Set());
      }
      existingHashesByFolder.get(entry.folder)!.add(entry.contentHash);

      const clonedBytes = new Uint8Array(entry.bytes);
      nextFiles.push({
        ...entry,
        id: `${resolved.relativePath}::${entry.contentHash}::${nextFiles.length}`,
        relativePath: resolved.relativePath,
        fileName: resolved.fileName,
        bytes: clonedBytes,
      });
      return true;
    };

    for (const path of depPaths) {
      const depEntry = sourceByPath.get(path);
      if (!depEntry) continue;
      if (insertDepEntry(depEntry)) {
        if (depEntry.folder === 'PCM' || depEntry.ext === 'PCM') copiedPcmCount++;
        else copiedKmpCount++;
      }
    }
  }

  return {
    nextTarget: {
      setName: target.setName,
      files: sortSetEntries(nextFiles),
    },
    summary: {
      copiedPrimaryCount,
      copiedKmpCount,
      copiedPcmCount,
      reusedDuplicateDepsCount,
      renamedCollisions,
    },
  };
}

// =========================================================================
// CAPACITOR ANDROID NATIVE EXPORT (.SET.ZIP & Documents/KORG_SETS/<SET>)
// =========================================================================

export function isCapacitorNativePlatform(): boolean {
  try {
    return typeof Capacitor !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const chunk = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    parts.push(String.fromCharCode(...chunk));
  }
  return btoa(parts.join(''));
}

export async function blobToBase64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  return uint8ArrayToBase64(new Uint8Array(buf));
}

export async function exportTargetSetZipNative(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId,
  dialogTitle: string = 'Save / Share KORG .SET.ZIP'
): Promise<{ filename: string; patchedCount: number; totalFiles: number; uri: string }> {
  const { blob, filename, patchedCount, totalFiles } = await buildTargetSetZipBlob(target, targetModel);
  const base64Data = await blobToBase64(blob);

  await Filesystem.writeFile({
    path: filename,
    data: base64Data,
    directory: Directory.Cache,
    recursive: true,
  });

  const { uri } = await Filesystem.getUri({
    path: filename,
    directory: Directory.Cache,
  });

  await Share.share({
    title: filename,
    text: `${filename} (${totalFiles} files)`,
    url: uri,
    files: [uri],
    dialogTitle,
  });

  return { filename, patchedCount, totalFiles, uri };
}

export async function writeTargetSetFolderNative(
  target: TargetKorgSet,
  targetModel: KorgTargetModelId,
  onProgress?: (current: number, total: number, filePath: string) => void,
  dialogTitle: string = 'Share KORG .SET Folder'
): Promise<{
  writtenFiles: number;
  patchedCount: number;
  rootName: string;
  fullPathLabel: string;
  folderUri: string;
}> {
  const rootSetName = normalizeSetName(target.setName);
  const baseRelDir = `KORG_SETS/${rootSetName}`;

  try {
    await Filesystem.requestPermissions();
  } catch {}

  let activeDirectory = Directory.Documents;
  let fullPathLabel = `Documents/${baseRelDir}`;

  // Ensure root KORG_SETS/<SET_NAME> folder exists; fallback gracefully if Android scoped storage rejects Documents
  try {
    await Filesystem.mkdir({
      path: baseRelDir,
      directory: activeDirectory,
      recursive: true,
    });
  } catch {
    activeDirectory = Directory.External;
    fullPathLabel = `Android/data/com.waelchetoui.clavier.oriental/files/${baseRelDir}`;
    await Filesystem.mkdir({
      path: baseRelDir,
      directory: activeDirectory,
      recursive: true,
    });
  }

  let writtenFiles = 0;
  let patchedCount = 0;
  const total = target.files.length;

  for (let i = 0; i < total; i++) {
    const file = target.files[i];
    onProgress?.(i + 1, total, file.relativePath);

    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(file, targetModel);
    if (report.wasPatched) patchedCount++;

    const fileBase64 = uint8ArrayToBase64(patchedBytes);
    await Filesystem.writeFile({
      path: `${baseRelDir}/${file.relativePath}`,
      data: fileBase64,
      directory: activeDirectory,
      recursive: true,
    });
    writtenFiles++;
  }

  let folderUri = fullPathLabel;
  try {
    const uriRes = await Filesystem.getUri({
      path: baseRelDir,
      directory: activeDirectory,
    });
    if (uriRes?.uri) folderUri = uriRes.uri;
  } catch {}

  // Build companion .SET.ZIP in Directory.Cache so native Android Share intent can transfer immediately to USB OTG / ZArchiver
  const { blob, filename } = await buildTargetSetZipBlob(target, targetModel);
  const zipBase64 = await blobToBase64(blob);
  await Filesystem.writeFile({
    path: filename,
    data: zipBase64,
    directory: Directory.Cache,
    recursive: true,
  });
  const { uri: shareUri } = await Filesystem.getUri({
    path: filename,
    directory: Directory.Cache,
  });

  await Share.share({
    title: rootSetName,
    text: `${rootSetName} -> ${fullPathLabel}`,
    url: shareUri,
    files: [shareUri],
    dialogTitle,
  });

  return {
    writtenFiles,
    patchedCount,
    rootName: rootSetName,
    fullPathLabel,
    folderUri,
  };
}
