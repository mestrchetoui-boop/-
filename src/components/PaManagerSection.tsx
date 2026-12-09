import React, { useState, useRef, useMemo, useEffect } from 'react';
import {
  FolderOpen,
  FolderPlus,
  FileArchive,
  HardDrive,
  Trash2,
  Undo2,
  Download,
  Copy,
  AlertTriangle,
  CheckCircle2,
  Search,
  Usb,
  Cpu,
  ChevronDown,
  ChevronUp,
  Layers,
  Check,
  X,
  Music2,
  Play,
  Square,
  Volume2,
  FileAudio,
  Upload,
  Scissors,
  Minus,
  Plus,
  Repeat,
  Share2,
  Sparkles,
} from 'lucide-react';
import {
  IndividualSoundInspectionResult,
  KORG_CANONICAL_FOLDERS,
  KORG_TARGET_MODELS,
  KorgFolderName,
  KorgSetFileEntry,
  KorgTargetModelId,
  LoadedKorgSet,
  TargetKorgSet,
  buildTargetSetZipBlob,
  computeTargetSetStats,
  copyIndividualSoundsIntoTargetSet,
  copyItemsIntoTargetSet,
  createEmptyTargetSet,
  deleteFileFromTargetSet,
  exportTargetSetZipNative,
  formatFileSize,
  inspectIndividualSoundsInBinaryFile,
  isCapacitorNativePlatform,
  normalizeSetName,
  patchKorgHeaderFirst32Bytes,
  previewHeaderPatches,
  readSetFromDirectoryHandle,
  readSetFromFileList,
  readSetFromZip,
  triggerWebBlobDownload,
  writeTargetSetFolderNative,
  writeTargetSetToDirectoryHandle,
  IndividualSoundEntry,
} from '../services/korgSetEngine';
import {
  ExtractedKorgAudioSample,
  KorgPcmExtractionResult,
  exportExtractedWavFile,
  extractBestSampleForIndividualSound,
  extractRealSamplesFromPcmEntry,
  extractSamplesForKmpEntry,
} from '../services/korgPcmWavExtractor';
import {
  UnifiedExtractorItem,
  UnifiedExtractorOutcome,
  batchSaveUnifiedVoiceItems,
  exportUnifiedVoiceItem,
  extractUnifiedVoicesFromFileList,
  extractUnifiedVoicesFromLoadedSet,
} from '../services/yamahaAndStyleExtractor';
import {
  exportKorgKmpPackage,
} from '../services/korgKmpPackageExporter';
import {
  MAX_CUTTER_VIDEO_BYTES,
  OpenedCutterMedia,
  ensureUnlockedAudioContext,
  exportCroppedWavForKeyboard,
  exportSelectedMediaSegmentToWav,
  isVideoLikeFile,
  openExternalMediaForCutter,
} from '../services/audioLoopCutter';
import { YamahaModelId } from '../services/yamahaMidi';

interface PaManagerSectionProps {
  isPro: boolean;
  onRequirePro: (featureLabel?: string) => void;
  onPadsImported: () => void;
  onGoToStage: () => void;
  lang: 'ar' | 'en';
  activeBrand?: 'korg' | 'yamaha';
  yamahaModel?: YamahaModelId;
}

const FOLDER_LABELS: Record<KorgFolderName | 'OTHER', { ar: string; en: string }> = {
  STYLE: { ar: 'STYLE (إيقاعات)', en: 'STYLE' },
  SOUND: { ar: 'SOUND (أصوات)', en: 'SOUND' },
  PERFORM: { ar: 'PERFORM (أداء)', en: 'PERFORM' },
  PAD: { ar: 'PAD (بادات)', en: 'PAD' },
  MULTISMP: { ar: 'MULTISMP (ملتي سامبل)', en: 'MULTISMP' },
  PCM: { ar: 'PCM (عينات الصوت)', en: 'PCM' },
  GLOBAL: { ar: 'GLOBAL (الإعدادات)', en: 'GLOBAL' },
  OTHER: { ar: 'أخرى', en: 'OTHER' },
};

const MODEL_ORDER: KorgTargetModelId[] = ['pa3x', 'pa4x', 'pa600', 'pa700', 'pa900', 'pa1000'];

const PA_WORKSPACE_TAB_KEY = 'korg_pa_workspace_tab_v1';
const PA_EXTRACTOR_SUBMODE_KEY = 'korg_pa_extractor_submode_v1';
const PA_VOICE_CATEGORY_KEY = 'korg_pa_voice_category_v1';
const PA_ONLY_LONG_VOICES_KEY = 'korg_pa_only_long_voices_v1';
const PA_BATCH_SEARCH_KEY = 'korg_pa_batch_search_v1';

function readDualStorage(key: string): string | null {
  try {
    const fromSession = sessionStorage.getItem(key);
    if (fromSession !== null) return fromSession;
  } catch {}
  try {
    return localStorage.getItem(key);
  } catch {}
  return null;
}

function writeDualStorage(key: string, value: string): void {
  try { sessionStorage.setItem(key, value); } catch {}
  try { localStorage.setItem(key, value); } catch {}
}

// Keep in-memory workspace state across SPA tab switches
let cachedSourceSetSession: LoadedKorgSet | null = null;
let cachedTargetSetSession: TargetKorgSet | null = null;
let cachedUnifiedOutcomeSession: UnifiedExtractorOutcome | null = null;
let cachedSelectedSampleIdsSession: Set<string> = new Set();

export const PaManagerSection: React.FC<PaManagerSectionProps> = ({
  lang,
}) => {
  const isAr = lang === 'ar';

  // Source SET state (loaded strictly from real user files/folders/ZIP)
  const [sourceSet, setSourceSet] = useState<LoadedKorgSet | null>(() => cachedSourceSetSession);
  const [sourceFolderTab, setSourceFolderTab] = useState<KorgFolderName | 'OTHER'>('STYLE');
  const [sourceSearch, setSourceSearch] = useState<string>('');
  const [selectedSourcePaths, setSelectedSourcePaths] = useState<Set<string>>(new Set());
  const [includeDependencies, setIncludeDependencies] = useState<boolean>(true);
  const [isLoadingSource, setIsLoadingSource] = useState<boolean>(false);
  const [sourceError, setSourceError] = useState<string | null>(null);

  // Target New .SET state + Undo history stack
  const [targetSet, setTargetSet] = useState<TargetKorgSet>(() => cachedTargetSetSession || createEmptyTargetSet('MY_CUSTOM.SET'));
  const [undoStack, setUndoStack] = useState<TargetKorgSet[]>([]);
  const [targetFolderTab, setTargetFolderTab] = useState<KorgFolderName | 'OTHER'>('STYLE');
  const [targetSearch, setTargetSearch] = useState<string>('');
  const [targetModel, setTargetModel] = useState<KorgTargetModelId>('pa3x');

  // Header inspector & export state
  const [expandedHeaderPath, setExpandedHeaderPath] = useState<string | null>(null);
  const [showPatchPreview, setShowPatchPreview] = useState<boolean>(false);
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [exportProgress, setExportProgress] = useState<{ current: number; total: number; file: string } | null>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'warn' | 'err'; text: string } | null>(null);

  // Individual Sound / Performance Inspector modal state
  const [soundInspection, setSoundInspection] = useState<IndividualSoundInspectionResult | null>(null);
  const [selectedIndividualSoundIds, setSelectedIndividualSoundIds] = useState<Set<string>>(new Set());
  const [soundInspectorSearch, setSoundInspectorSearch] = useState<string>('');

  // Real PCM/KMP -> WAV Extractor & Audio Preview state
  const [pcmExtractorResult, setPcmExtractorResult] = useState<KorgPcmExtractionResult | null>(null);
  const [pcmExtractorSearch, setPcmExtractorSearch] = useState<string>('');
  const [playingSampleId, setPlayingSampleId] = useState<string | null>(null);
  const [busyWavId, setBusyWavId] = useState<string | null>(null);
  const extractedSampleCacheRef = useRef<Map<string, ExtractedKorgAudioSample>>(new Map());
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const previewObjectUrlRef = useRef<string | null>(null);
  const previewCtxRef = useRef<AudioContext | null>(null);
  const previewSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const previewSessionCounterRef = useRef<number>(0);

  // Independent Workspace Tab & Standalone Kronos / Korg Pa / Yamaha Voices Extractor + External Loop Cutter
  const [paWorkspaceTab, setPaWorkspaceTab] = useState<'manager' | 'extractor'>(() =>
    readDualStorage(PA_WORKSPACE_TAB_KEY) === 'extractor' ? 'extractor' : 'manager'
  );
  const [extractorSubMode, setExtractorSubMode] = useState<'voices' | 'cutter'>(() =>
    readDualStorage(PA_EXTRACTOR_SUBMODE_KEY) === 'cutter' ? 'cutter' : 'voices'
  );
  const [unifiedOutcome, setUnifiedOutcome] = useState<UnifiedExtractorOutcome | null>(() => cachedUnifiedOutcomeSession);
  const [voiceCategoryFilter, setVoiceCategoryFilter] = useState<'all' | 'instrument' | 'drum'>(() => {
    const saved = readDualStorage(PA_VOICE_CATEGORY_KEY);
    return saved === 'instrument' || saved === 'drum' ? saved : 'all';
  });
  const [onlyLongVoicesFilter, setOnlyLongVoicesFilter] = useState<boolean>(() =>
    readDualStorage(PA_ONLY_LONG_VOICES_KEY) !== 'false'
  );
  const [batchSearch, setBatchSearch] = useState<string>(() => readDualStorage(PA_BATCH_SEARCH_KEY) || '');
  const [isBatchExtracting, setIsBatchExtracting] = useState<boolean>(false);
  const [selectedSampleIds, setSelectedSampleIds] = useState<Set<string>>(() => new Set(cachedSelectedSampleIdsSession));
  const [isBatchSavingSamples, setIsBatchSavingSamples] = useState<boolean>(false);
  const [isExportingKmpPackage, setIsExportingKmpPackage] = useState<boolean>(false);
  const [batchSaveProgress, setBatchSaveProgress] = useState<{ current: number; total: number; fileName: string } | null>(null);
  const [batchSavedNotice, setBatchSavedNotice] = useState<{
    type: 'ok' | 'err';
    count?: number;
    path?: string;
    isNative?: boolean;
    isKmpPackage?: boolean;
    kmpName?: string;
    multisampleTitle?: string;
    message?: string;
  } | null>(null);

  // External Audio / Loop Cutter state (ObjectURL instant preview + segment-only WAV export)
  const [cutterAudio, setCutterAudio] = useState<OpenedCutterMedia | null>(null);
  const [cutterStartMs, setCutterStartMs] = useState<number>(0);
  const [cutterEndMs, setCutterEndMs] = useState<number>(0);
  const [cutterOutputName, setCutterOutputName] = useState<string>('');
  const [isCutterDecoding, setIsCutterDecoding] = useState<boolean>(false);
  const [cutterError, setCutterError] = useState<string | null>(null);
  const [isCutterPlaying, setIsCutterPlaying] = useState<boolean>(false);
  const [isCutterExporting, setIsCutterExporting] = useState<boolean>(false);
  const [cutterPlayheadMs, setCutterPlayheadMs] = useState<number | null>(null);
  const cutterDecodeSessionRef = useRef<number>(0);
  const cutterAbortRef = useRef<AbortController | null>(null);
  const cutterMediaRef = useRef<HTMLVideoElement | null>(null);
  const cutterObjectUrlRef = useRef<string | null>(null);
  const cutterLoopBoundsRef = useRef<{ startMs: number; endMs: number }>({ startMs: 0, endMs: 0 });

  const bankFilesInputRef = useRef<HTMLInputElement>(null);
  const zipInputRef = useRef<HTMLInputElement>(null);
  const extractorFilesInputRef = useRef<HTMLInputElement>(null);
  const extractorZipInputRef = useRef<HTMLInputElement>(null);
  const cutterFileInputRef = useRef<HTMLInputElement>(null);
  const cutterCanvasRef = useRef<HTMLCanvasElement>(null);
  const loopAnimFrameRef = useRef<number | null>(null);
  const cutterDragTargetRef = useRef<'start' | 'end' | null>(null);

  const stopWavPreview = () => {
    previewSessionCounterRef.current += 1;
    if (loopAnimFrameRef.current !== null) {
      window.cancelAnimationFrame(loopAnimFrameRef.current);
      loopAnimFrameRef.current = null;
    }
    if (cutterMediaRef.current) {
      try {
        cutterMediaRef.current.pause();
      } catch {}
    }
    if (previewAudioRef.current) {
      try {
        previewAudioRef.current.onended = null;
        previewAudioRef.current.onerror = null;
        previewAudioRef.current.pause();
        previewAudioRef.current.src = '';
        previewAudioRef.current.load();
      } catch {}
      previewAudioRef.current = null;
    }
    if (previewObjectUrlRef.current) {
      try {
        URL.revokeObjectURL(previewObjectUrlRef.current);
      } catch {}
      previewObjectUrlRef.current = null;
    }
    if (previewSourceRef.current) {
      try {
        previewSourceRef.current.onended = null;
        previewSourceRef.current.stop();
        previewSourceRef.current.disconnect();
      } catch {}
      previewSourceRef.current = null;
    }
    setPlayingSampleId(null);
    setIsCutterPlaying(false);
    setCutterPlayheadMs(null);
  };

  useEffect(() => {
    cachedSourceSetSession = sourceSet;
  }, [sourceSet]);

  useEffect(() => {
    cachedTargetSetSession = targetSet;
  }, [targetSet]);

  useEffect(() => {
    cachedUnifiedOutcomeSession = unifiedOutcome;
  }, [unifiedOutcome]);

  useEffect(() => {
    cachedSelectedSampleIdsSession = selectedSampleIds;
  }, [selectedSampleIds]);

  useEffect(() => {
    const persistWorkspaceState = () => {
      writeDualStorage(PA_WORKSPACE_TAB_KEY, paWorkspaceTab);
      writeDualStorage(PA_EXTRACTOR_SUBMODE_KEY, extractorSubMode);
      writeDualStorage(PA_VOICE_CATEGORY_KEY, voiceCategoryFilter);
      writeDualStorage(PA_ONLY_LONG_VOICES_KEY, onlyLongVoicesFilter ? 'true' : 'false');
      writeDualStorage(PA_BATCH_SEARCH_KEY, batchSearch);
    };
    persistWorkspaceState();

    const handleBackgroundFlush = () => {
      if (document.visibilityState === 'hidden') {
        persistWorkspaceState();
      }
    };
    document.addEventListener('visibilitychange', handleBackgroundFlush);
    window.addEventListener('pagehide', persistWorkspaceState);
    return () => {
      document.removeEventListener('visibilitychange', handleBackgroundFlush);
      window.removeEventListener('pagehide', persistWorkspaceState);
    };
  }, [paWorkspaceTab, extractorSubMode, voiceCategoryFilter, onlyLongVoicesFilter, batchSearch]);

  useEffect(() => {
    return () => {
      stopWavPreview();
      if (cutterObjectUrlRef.current) {
        try {
          URL.revokeObjectURL(cutterObjectUrlRef.current);
        } catch {}
        cutterObjectUrlRef.current = null;
      }
      if (previewCtxRef.current) {
        previewCtxRef.current.close().catch(() => {});
        previewCtxRef.current = null;
      }
    };
  }, []);

  const playExtractedWavSample = async (playKey: string, sample: ExtractedKorgAudioSample) => {
    if (playingSampleId === playKey) {
      stopWavPreview();
      return;
    }
    stopWavPreview();
    const myToken = previewSessionCounterRef.current;

    try {
      const url = URL.createObjectURL(sample.wavBlob);
      if (previewSessionCounterRef.current !== myToken) {
        try {
          URL.revokeObjectURL(url);
        } catch {}
        return;
      }
      previewObjectUrlRef.current = url;
      const audio = new Audio(url);
      previewAudioRef.current = audio;
      audio.onended = () => {
        if (previewSessionCounterRef.current === myToken) stopWavPreview();
      };
      audio.onerror = () => {
        if (previewSessionCounterRef.current === myToken) stopWavPreview();
      };
      setPlayingSampleId(playKey);
      await audio.play();
      if (previewSessionCounterRef.current !== myToken) {
        try {
          audio.pause();
          audio.src = '';
        } catch {}
      }
    } catch {
      if (previewSessionCounterRef.current !== myToken) return;
      // Fallback: decode the exact WAV bytes via WebAudio AudioContext
      try {
        stopWavPreview();
        const fallbackToken = previewSessionCounterRef.current;
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (!previewCtxRef.current) {
          previewCtxRef.current = new AudioCtx();
        }
        const ctx = previewCtxRef.current;
        if (ctx.state === 'suspended') {
          await ctx.resume();
        }
        if (previewSessionCounterRef.current !== fallbackToken) return;
        const decoded = await ctx.decodeAudioData(sample.wavBytes.slice().buffer);
        if (previewSessionCounterRef.current !== fallbackToken) return;
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.connect(ctx.destination);
        src.onended = () => {
          if (previewSessionCounterRef.current === fallbackToken) stopWavPreview();
        };
        previewSourceRef.current = src;
        setPlayingSampleId(playKey);
        src.start(0);
      } catch {
        if (previewSessionCounterRef.current === myToken) {
          stopWavPreview();
          setStatusMessage({
            type: 'err',
            text: isAr
              ? `تعذر تشغيل معاينة ${sample.name} على هذا المتصفح، يمكنك تصديره كملف .WAV مباشرة.`
              : `Audio preview failed for ${sample.name}; you can still export the real .WAV file directly.`,
          });
        }
      }
    }
  };

  const resolveSampleForEntry = async (
    entry: KorgSetFileEntry
  ): Promise<ExtractedKorgAudioSample | null> => {
    const cached = extractedSampleCacheRef.current.get(entry.id);
    if (cached) return cached;

    const result =
      entry.folder === 'PCM' || entry.ext === 'PCM'
        ? await extractRealSamplesFromPcmEntry(entry, [], sourceSet)
        : await extractSamplesForKmpEntry(entry, sourceSet);

    if (result.samples.length === 0) {
      setStatusMessage({
        type: 'warn',
        text: isAr
          ? result.errorAr || `لم يتم العثور على عينات PCM صالحة داخل ${entry.fileName}.`
          : result.errorEn || `No valid PCM samples found inside ${entry.fileName}.`,
      });
      return null;
    }
    extractedSampleCacheRef.current.set(entry.id, result.samples[0]);
    return result.samples[0];
  };

  const handleOpenPcmExtractorModal = async (entry: KorgSetFileEntry) => {
    setBusyWavId(`extract_${entry.id}`);
    try {
      const result =
        entry.folder === 'PCM' || entry.ext === 'PCM'
          ? await extractRealSamplesFromPcmEntry(entry, [], sourceSet)
          : await extractSamplesForKmpEntry(entry, sourceSet);
      setPcmExtractorSearch('');
      setPcmExtractorResult(result);
      if (result.samples.length > 0) {
        extractedSampleCacheRef.current.set(entry.id, result.samples[0]);
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handlePreviewEntryWav = async (entry: KorgSetFileEntry) => {
    const playKey = `entry_${entry.id}`;
    if (playingSampleId === playKey) {
      stopWavPreview();
      return;
    }
    setBusyWavId(playKey);
    try {
      const sample = await resolveSampleForEntry(entry);
      if (sample) {
        await playExtractedWavSample(playKey, sample);
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExportEntryWav = async (entry: KorgSetFileEntry) => {
    const busyKey = `export_${entry.id}`;
    setBusyWavId(busyKey);
    try {
      const result =
        entry.folder === 'PCM' || entry.ext === 'PCM'
          ? await extractRealSamplesFromPcmEntry(entry, [], sourceSet)
          : await extractSamplesForKmpEntry(entry, sourceSet);

      if (result.samples.length === 0) {
        setStatusMessage({
          type: 'warn',
          text: isAr
            ? result.errorAr || `لا توجد عينة PCM غير مشفرة قابلة للتصدير في ${entry.fileName}.`
            : result.errorEn || `No exportable unencrypted PCM sample in ${entry.fileName}.`,
        });
        return;
      }

      if (result.samples.length > 1) {
        setPcmExtractorSearch('');
        setPcmExtractorResult(result);
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم استخراج ${result.samples.length} عينة حقيقية من ${entry.fileName}. استمع لأي عينة وصدّرها بصيغة .WAV للأورج.`
            : `Extracted ${result.samples.length} real samples from ${entry.fileName}. Preview and export any sample as .WAV.`,
        });
        return;
      }

      const exp = await exportExtractedWavFile(
        result.samples[0],
        isAr ? `حفظ / مشاركة عينة ${result.samples[0].name} (.WAV للأورج)` : `Save / Share ${result.samples[0].name} (.WAV)`
      );
      setStatusMessage({
        type: 'ok',
        text: exp.nativeShared
          ? isAr
            ? `تم استخراج ${exp.fileName} (44100 Hz 16-bit Mono WAV) وحفظه في Cache وفتح نافذة الحفظ/المشاركة للأورج.`
            : `Extracted ${exp.fileName} (44100 Hz 16-bit Mono WAV) to Cache and opened share sheet.`
          : isAr
          ? `تم تصدير ملف الصوت الحقيقي ${exp.fileName} (44100 Hz 16-bit Mono WAV · ${formatFileSize(result.samples[0].wavBytes.byteLength)}) جاهز للاستيراد في الأورج.`
          : `Exported real WAV ${exp.fileName} (44100 Hz 16-bit Mono WAV · ${formatFileSize(result.samples[0].wavBytes.byteLength)}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg || (isAr ? 'تعذر تصدير ملف .WAV.' : 'Failed exporting .WAV file.'),
        });
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExportSampleDirectWav = async (sample: ExtractedKorgAudioSample) => {
    setBusyWavId(`sample_export_${sample.id}`);
    try {
      const exp = await exportExtractedWavFile(
        sample,
        isAr ? `حفظ / مشاركة ${sample.name} (.WAV للأورج)` : `Save / Share ${sample.name} (.WAV)`
      );
      setStatusMessage({
        type: 'ok',
        text: exp.nativeShared
          ? isAr
            ? `تم حفظ ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) في Cache وفتح نافذة المشاركة.`
            : `Saved ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) to Cache and opened share sheet.`
          : isAr
          ? `تم تصدير ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) جاهز لـ Import WAV في الأورج.`
          : `Exported ${exp.fileName} (44100 Hz 16-bit Mono · ${sample.durationSeconds.toFixed(2)}s) for Keyboard Import WAV.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg || (isAr ? 'تعذر تصدير ملف .WAV.' : 'WAV export failed.'),
        });
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExtractorFilesSelected = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    stopWavPreview();
    setExtractorSubMode('voices');
    setIsBatchExtracting(true);
    setBatchSearch('');
    setVoiceCategoryFilter('all');
    setSelectedSampleIds(new Set());
    setBatchSavedNotice(null);
    try {
      const outcome = await extractUnifiedVoicesFromFileList(files);
      setUnifiedOutcome(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setUnifiedOutcome({
        sourceLabel: files[0]?.name || 'KORG / YAMAHA',
        filesScanned: files.length,
        items: [],
        skippedEncryptedFiles: [],
        errorAr: msg || 'تعذر قراءة الملفات المختارة لاستخراج الأصوات.',
        errorEn: msg || 'Failed to read selected files for voice extraction.',
      });
    } finally {
      setIsBatchExtracting(false);
    }
  };

  const handleExtractFromOpenedSourceSet = async () => {
    if (!sourceSet) return;
    stopWavPreview();
    setExtractorSubMode('voices');
    setIsBatchExtracting(true);
    setBatchSearch('');
    setVoiceCategoryFilter('all');
    setSelectedSampleIds(new Set());
    setBatchSavedNotice(null);
    try {
      const outcome = await extractUnifiedVoicesFromLoadedSet(sourceSet);
      setUnifiedOutcome(outcome);
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      setUnifiedOutcome({
        sourceLabel: sourceSet.setName,
        filesScanned: sourceSet.files.length,
        items: [],
        skippedEncryptedFiles: [],
        errorAr: msg || 'تعذر استخراج الأصوات من السيت المفتوح.',
        errorEn: msg || 'Failed to extract voice samples from loaded SET.',
      });
    } finally {
      setIsBatchExtracting(false);
    }
  };

  const handleExtractorDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const dtFiles = e.dataTransfer?.files;
    if (dtFiles && dtFiles.length > 0 && Array.from(dtFiles).every((f) => f.size > 0 || /\./.test(f.name))) {
      const items = e.dataTransfer?.items;
      const hasDirectory =
        items &&
        Array.from(items).some((it) => {
          const entry = it.webkitGetAsEntry?.();
          return Boolean(entry?.isDirectory);
        });
      if (!hasDirectory) {
        await handleExtractorFilesSelected(dtFiles);
        return;
      }
    }

    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      const collected: Array<{ relativePath: string; file: File }> = [];
      const walkEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
        if (entry.isFile) {
          await new Promise<void>((resolve) => {
            (entry as FileSystemFileEntry).file(
              (file) => {
                collected.push({ relativePath: `${prefix}${file.name}`, file });
                resolve();
              },
              () => resolve()
            );
          });
        } else if (entry.isDirectory) {
          const reader = (entry as FileSystemDirectoryEntry).createReader();
          const children: FileSystemEntry[] = [];
          while (true) {
            const batch = await new Promise<FileSystemEntry[]>((resolve) =>
              reader.readEntries(resolve, () => resolve([]))
            );
            if (batch.length === 0) break;
            children.push(...batch);
          }
          for (const child of children) {
            await walkEntry(child, `${prefix}${entry.name}/`);
          }
        }
      };

      stopWavPreview();
      setIsBatchExtracting(true);
      setBatchSearch('');
      setVoiceCategoryFilter('all');
      setSelectedSampleIds(new Set());
      setBatchSavedNotice(null);
      try {
        for (let i = 0; i < items.length; i++) {
          const entry = items[i].webkitGetAsEntry?.();
          if (entry) await walkEntry(entry, '');
        }
        if (collected.length > 0) {
          const { readSetFromRawEntries } = await import('../services/korgSetEngine');
          const loaded = await readSetFromRawEntries(
            collected,
            collected[0].relativePath.split('/')[0] || 'KORG_YAMAHA_VOICES',
            'folder'
          );
          const outcome = await extractUnifiedVoicesFromLoadedSet(loaded);
          setUnifiedOutcome(outcome);
          return;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        setUnifiedOutcome({
          sourceLabel: 'VOICES',
          filesScanned: 0,
          items: [],
          skippedEncryptedFiles: [],
          errorAr: msg || 'تعذر قراءة المجلد المسحوب.',
          errorEn: msg || 'Failed reading dropped folder.',
        });
      } finally {
        setIsBatchExtracting(false);
      }
    }

    if (dtFiles && dtFiles.length > 0) {
      await handleExtractorFilesSelected(dtFiles);
    }
  };

  const handlePlayUnifiedItem = async (item: UnifiedExtractorItem) => {
    await playExtractedWavSample(item.id, item.wavSample);
  };

  const handleExportUnifiedItem = async (item: UnifiedExtractorItem) => {
    setBusyWavId(`sample_export_${item.id}`);
    try {
      const exp = await exportUnifiedVoiceItem(
        item,
        isAr
          ? `حفظ / مشاركة ${item.displayTitle} (.WAV للأورج)`
          : `Save / Share ${item.displayTitle} (.WAV)`
      );
      setStatusMessage({
        type: 'ok',
        text: exp.nativeShared
          ? isAr
            ? `تم حفظ ${exp.fileName} في Cache وفتح نافذة المشاركة للأورج.`
            : `Saved ${exp.fileName} to Cache and opened native share sheet.`
          : isAr
          ? `تم تصدير ${exp.fileName} جاهزاً لـ Import WAV في الأورج.`
          : `Exported ${exp.fileName} ready for keyboard Import WAV.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg || (isAr ? 'تعذر تصدير ملف .WAV.' : 'WAV export failed.'),
        });
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const toggleSampleSelection = (sampleId: string) => {
    setSelectedSampleIds((prev) => {
      const next = new Set(prev);
      if (next.has(sampleId)) next.delete(sampleId);
      else next.add(sampleId);
      return next;
    });
  };

  // External Audio / Loop Cutter handlers
  const openCutterFilePicker = () => {
    try {
      previewCtxRef.current = ensureUnlockedAudioContext(previewCtxRef.current);
    } catch {
      // Ignore if AudioContext creation is deferred
    }
    cutterFileInputRef.current?.click();
  };

  const cancelCutterDecode = () => {
    cutterDecodeSessionRef.current += 1;
    if (cutterAbortRef.current) {
      try {
        cutterAbortRef.current.abort();
      } catch {}
      cutterAbortRef.current = null;
    }
    setIsCutterDecoding(false);
    setCutterError(
      isAr
        ? 'تم إلغاء قراءة الملف. يمكنك اختيار ملف صوتي أو فيديو آخر الآن.'
        : 'Decoding cancelled. You can choose another audio or video file now.'
    );
  };

  const handleCutterFileSelected = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    stopWavPreview();
    setExtractorSubMode('cutter');
    setCutterError(null);

    if (cutterAbortRef.current) {
      try {
        cutterAbortRef.current.abort();
      } catch {}
    }

    const videoLike = isVideoLikeFile(file);
    if (videoLike && file.size > MAX_CUTTER_VIDEO_BYTES) {
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
      setIsCutterDecoding(false);
      setCutterError(
        isAr
          ? `حجم الفيديو كبير جداً (${sizeMb} MB — الحد الأقصى 500 MB). يرجى اختيار فيديو أقصر.`
          : `Video is too large (${sizeMb} MB — max 500 MB). Please choose a shorter video.`
      );
      return;
    }

    const sessionToken = ++cutterDecodeSessionRef.current;
    const abortController = new AbortController();
    cutterAbortRef.current = abortController;
    setIsCutterDecoding(true);

    try {
      const opened = await openExternalMediaForCutter(file, abortController.signal);
      if (cutterDecodeSessionRef.current !== sessionToken) {
        try {
          URL.revokeObjectURL(opened.objectUrl);
        } catch {}
        return;
      }

      if (cutterObjectUrlRef.current && cutterObjectUrlRef.current !== opened.objectUrl) {
        try {
          URL.revokeObjectURL(cutterObjectUrlRef.current);
        } catch {}
      }
      cutterObjectUrlRef.current = opened.objectUrl;

      setCutterAudio(opened);
      setCutterStartMs(0);
      setCutterEndMs(opened.durationMs);
      cutterLoopBoundsRef.current = { startMs: 0, endMs: opened.durationMs };
      setCutterOutputName(`${opened.baseName}_LOOP`);
    } catch (err) {
      if (cutterDecodeSessionRef.current !== sessionToken) return;
      const rawMsg = err instanceof Error ? err.message : '';
      if (rawMsg === 'DECODE_ABORTED') return;
      setCutterAudio(null);

      if (rawMsg.startsWith('VIDEO_TOO_LARGE:')) {
        const sizeMb = rawMsg.split(':')[1] || '> 500';
        setCutterError(
          isAr
            ? `حجم الفيديو كبير جداً (${sizeMb} MB — الحد الأقصى 500 MB).`
            : `Video is too large (${sizeMb} MB — max 500 MB).`
        );
      } else if (rawMsg === 'EMPTY_AUDIO_FILE') {
        setCutterError(
          isAr ? 'الملف المختار فارغ (0 بايت).' : 'The selected file is empty (0 bytes).'
        );
      } else {
        setCutterError(
          isAr
            ? `تعذر فتح ملف الصوت/الفيديو للمعاينة${rawMsg ? ` (${rawMsg})` : ''}.`
            : `Could not open this audio/video file for preview${rawMsg ? ` (${rawMsg})` : ''}.`
        );
      }
    } finally {
      if (cutterAbortRef.current === abortController) {
        cutterAbortRef.current = null;
      }
      if (cutterDecodeSessionRef.current === sessionToken) {
        setIsCutterDecoding(false);
      }
    }
  };

  const formatTimeMs = (ms: number): string => {
    const safe = Math.max(0, Math.round(ms));
    const minutes = Math.floor(safe / 60000);
    const seconds = Math.floor((safe % 60000) / 1000);
    const millis = safe % 1000;
    return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
  };

  const nudgeCutterStartMs = (deltaMs: number) => {
    if (!cutterAudio) return;
    setCutterStartMs((prev) => Math.max(0, Math.min(cutterEndMs - 20, prev + deltaMs)));
  };

  const nudgeCutterEndMs = (deltaMs: number) => {
    if (!cutterAudio) return;
    setCutterEndMs((prev) => Math.max(cutterStartMs + 20, Math.min(cutterAudio.durationMs, prev + deltaMs)));
  };

  const handleToggleCutterLoopPreview = async () => {
    if (!cutterAudio) return;
    if (isCutterPlaying) {
      stopWavPreview();
      return;
    }

    stopWavPreview();
    const myToken = previewSessionCounterRef.current;
    const media = cutterMediaRef.current;
    if (!media) return;

    try {
      if (media.src !== cutterAudio.objectUrl) {
        media.src = cutterAudio.objectUrl;
      }
      media.muted = false;
      media.loop = false;
      media.currentTime = Math.max(0, cutterLoopBoundsRef.current.startMs / 1000);
      setIsCutterPlaying(true);

      await media.play();
      if (previewSessionCounterRef.current !== myToken) return;

      const tickPlayhead = () => {
        if (previewSessionCounterRef.current !== myToken || !cutterMediaRef.current) return;
        const m = cutterMediaRef.current;
        const { startMs, endMs } = cutterLoopBoundsRef.current;
        const curMs = m.currentTime * 1000;

        if (curMs >= endMs - 14 || curMs < startMs - 40 || m.ended) {
          m.currentTime = Math.max(0, startMs / 1000);
          if (m.paused) {
            m.play().catch(() => {});
          }
          setCutterPlayheadMs(startMs);
        } else {
          setCutterPlayheadMs(Math.round(Math.max(startMs, Math.min(endMs, curMs))));
        }

        loopAnimFrameRef.current = window.requestAnimationFrame(tickPlayhead);
      };
      loopAnimFrameRef.current = window.requestAnimationFrame(tickPlayhead);
    } catch {
      if (previewSessionCounterRef.current === myToken) {
        stopWavPreview();
      }
    }
  };

  // Sync Start/End bounds live for seamless <video>/<audio> loop preview
  useEffect(() => {
    cutterLoopBoundsRef.current = { startMs: cutterStartMs, endMs: cutterEndMs };
    if (!isCutterPlaying || !cutterMediaRef.current || !cutterAudio) return;
    const curMs = cutterMediaRef.current.currentTime * 1000;
    if (curMs < cutterStartMs - 20 || curMs > cutterEndMs) {
      try {
        cutterMediaRef.current.currentTime = Math.max(0, cutterStartMs / 1000);
      } catch {}
    }
  }, [cutterStartMs, cutterEndMs, isCutterPlaying, cutterAudio]);

  // Draw crisp Pa5X Black & Gold Waveform + Start/End Trim Markers + Live Playhead
  useEffect(() => {
    if (paWorkspaceTab !== 'extractor' || extractorSubMode !== 'cutter' || !cutterAudio) return;
    const canvas = cutterCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    const midY = h / 2;
    const duration = Math.max(1, cutterAudio.durationMs);
    const startX = (cutterStartMs / duration) * w;
    const endX = (cutterEndMs / duration) * w;

    // Dark Slate Canvas Background
    ctx.fillStyle = '#0B0D12';
    ctx.fillRect(0, 0, w, h);

    // Highlighted Loop Region
    ctx.fillStyle = 'rgba(56, 189, 248, 0.14)';
    ctx.fillRect(startX, 0, Math.max(2, endX - startX), h);

    // Subtle Center Line
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(w, midY);
    ctx.stroke();

    // Waveform Bars
    const peaks = cutterAudio.waveformPeaks;
    const barW = w / peaks.length;
    for (let i = 0; i < peaks.length; i++) {
      const x = i * barW;
      const barCenter = x + barW * 0.5;
      const inSelection = barCenter >= startX && barCenter <= endX;
      const amp = Math.max(0.03, peaks[i]) * (h * 0.42);
      ctx.fillStyle = inSelection ? '#38BDF8' : 'rgba(148, 163, 184, 0.28)';
      ctx.fillRect(x, midY - amp, Math.max(1.5, barW - 0.8), amp * 2);
    }

    // Playhead Marker
    if (cutterPlayheadMs !== null) {
      const phX = (cutterPlayheadMs / duration) * w;
      ctx.strokeStyle = '#38bdf8';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(phX, 0);
      ctx.lineTo(phX, h);
      ctx.stroke();
    }

    // Start Marker (Emerald)
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(startX, 0);
    ctx.lineTo(startX, h);
    ctx.stroke();
    ctx.fillStyle = '#34d399';
    ctx.fillRect(Math.min(w - 18, Math.max(0, startX)), 0, 18, 16);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('S', Math.min(w - 13, Math.max(5, startX + 5)), 12);

    // End Marker (Rose)
    ctx.strokeStyle = '#fb7185';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(endX, 0);
    ctx.lineTo(endX, h);
    ctx.stroke();
    ctx.fillStyle = '#fb7185';
    ctx.fillRect(Math.max(0, Math.min(w - 18, endX - 18)), h - 16, 18, 16);
    ctx.fillStyle = '#000000';
    ctx.font = 'bold 10px monospace';
    ctx.fillText('E', Math.max(5, Math.min(w - 13, endX - 13)), h - 4);
  }, [
    paWorkspaceTab,
    extractorSubMode,
    cutterAudio,
    cutterStartMs,
    cutterEndMs,
    cutterPlayheadMs,
  ]);

  const updateMarkerFromCanvasPointer = (clientX: number, targetMode?: 'start' | 'end') => {
    if (!cutterAudio || !cutterCanvasRef.current) return;
    const rect = cutterCanvasRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const clickedMs = Math.round(ratio * cutterAudio.durationMs);
    const chosen =
      targetMode ||
      (Math.abs(clickedMs - cutterStartMs) <= Math.abs(clickedMs - cutterEndMs)
        ? 'start'
        : 'end');
    cutterDragTargetRef.current = chosen;
    if (chosen === 'start') {
      setCutterStartMs(Math.max(0, Math.min(cutterEndMs - 20, clickedMs)));
    } else {
      setCutterEndMs(Math.max(cutterStartMs + 20, Math.min(cutterAudio.durationMs, clickedMs)));
    }
  };

  const handleExportCroppedLoopWav = async () => {
    if (!cutterAudio) return;
    stopWavPreview();
    setIsCutterExporting(true);
    setCutterError(null);
    const abortController = new AbortController();
    cutterAbortRef.current = abortController;

    try {
      previewCtxRef.current = ensureUnlockedAudioContext(previewCtxRef.current);
      const cropped = await exportSelectedMediaSegmentToWav(
        cutterAudio,
        cutterStartMs,
        cutterEndMs,
        cutterOutputName || `${cutterAudio.baseName}_LOOP`,
        previewCtxRef.current,
        abortController.signal
      );
      const exp = await exportCroppedWavForKeyboard(
        cropped,
        isAr ? 'حفظ / مشاركة المقطع الصوتي (.WAV للأورج)' : 'Save / Share Cut Loop (.WAV)'
      );
      setStatusMessage({
        type: 'ok',
        text: exp.nativeShared
          ? isAr
            ? `تم قص وتصدير ${exp.fileName} (44100 Hz 16-bit Mono · ${cropped.durationSeconds.toFixed(2)}s) في Cache وفتح نافذة المشاركة.`
            : `Cropped & saved ${exp.fileName} (44100 Hz 16-bit Mono · ${cropped.durationSeconds.toFixed(2)}s) to Cache.`
          : isAr
          ? `تم قص وتنزيل ${exp.fileName} (44100 Hz 16-bit Mono WAV) جاهزاً للاستيراد في الأورج.`
          : `Cropped & exported ${exp.fileName} (44100 Hz 16-bit Mono WAV) for keyboard Import WAV.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'DECODE_ABORTED' || /cancel|abort/i.test(msg)) return;
      const friendly =
        msg === 'VIDEO_HAS_NO_AUDIO'
          ? isAr
            ? 'هذا الفيديو صامت ولا يحتوي على مسار صوتي لاستخراجه.'
            : 'This video has no audio track to extract.'
          : msg === 'SEGMENT_TOO_LONG_45S'
          ? isAr
            ? 'المقطع المحدد أطول من 45 ثانية؛ يرجى تضييق البداية والنهاية ثم إعادة التصدير.'
            : 'Selected segment is over 45s; narrow Start/End points and export again.'
          : msg || (isAr ? 'تعذر استخراج المقطع وتحويله إلى .WAV.' : 'Failed exporting cropped .WAV file.');
      setCutterError(friendly);
      setStatusMessage({
        type: 'err',
        text: friendly,
      });
    } finally {
      if (cutterAbortRef.current === abortController) {
        cutterAbortRef.current = null;
      }
      setIsCutterExporting(false);
    }
  };

  const matchesSampleQuery = (s: ExtractedKorgAudioSample, rawQuery: string): boolean => {
    const q = rawQuery.trim().toLowerCase();
    if (!q) return true;
    const fields = [
      s.displayTitle,
      s.name,
      s.instrumentName || '',
      s.multisampleName || '',
      s.programName || '',
      s.sourceFileName,
      s.rootKeyLabel || '',
      s.rootKeyLabel ? `درجة: ${s.rootKeyLabel}` : '',
      s.rootKeyLabel ? `root: ${s.rootKeyLabel}` : '',
      s.suggestedFileName,
    ];
    return fields.some((f) => f.toLowerCase().includes(q));
  };

  const unifiedDurationStats = useMemo(() => {
    if (!unifiedOutcome) return { total: 0, longCount: 0, shortCount: 0 };
    let longCount = 0;
    for (const item of unifiedOutcome.items) {
      if (item.durationSeconds >= 0.45) longCount++;
    }
    return {
      total: unifiedOutcome.items.length,
      longCount,
      shortCount: unifiedOutcome.items.length - longCount,
    };
  }, [unifiedOutcome]);

  const unifiedCategoryCounts = useMemo(() => {
    if (!unifiedOutcome) return { all: 0, instrument: 0, drum: 0 };
    let all = 0;
    let instrument = 0;
    let drum = 0;
    for (const item of unifiedOutcome.items) {
      if (onlyLongVoicesFilter && item.durationSeconds < 0.45) continue;
      all++;
      if (item.sampleCategory === 'drum') drum++;
      else instrument++;
    }
    return { all, instrument, drum };
  }, [unifiedOutcome, onlyLongVoicesFilter]);

  const filteredUnifiedItems = useMemo(() => {
    if (!unifiedOutcome) return [];
    const q = batchSearch.trim().toLowerCase();
    return unifiedOutcome.items.filter((item) => {
      if (onlyLongVoicesFilter && item.durationSeconds < 0.45) {
        return false;
      }
      if (voiceCategoryFilter !== 'all' && item.sampleCategory !== voiceCategoryFilter) {
        return false;
      }
      if (!q) return true;
      if (matchesSampleQuery(item.wavSample, q)) return true;
      const categoryTokens =
        item.sampleCategory === 'drum' ? 'drum kit perc طبلة إيقاع كيت' : 'instrument voice آلة صوت';
      const fields = [
        item.displayTitle,
        item.sourceFileName,
        item.platformBadge,
        categoryTokens,
        item.rootKeyLabel || '',
        item.suggestedFileName,
      ];
      return fields.some((f) => f.toLowerCase().includes(q));
    });
  }, [unifiedOutcome, batchSearch, voiceCategoryFilter, onlyLongVoicesFilter]);

  const selectedUnifiedItems = useMemo(() => {
    if (!unifiedOutcome || selectedSampleIds.size === 0) return [];
    return unifiedOutcome.items.filter((item) => selectedSampleIds.has(item.id));
  }, [unifiedOutcome, selectedSampleIds]);

  const allFilteredSelected = useMemo(() => {
    if (filteredUnifiedItems.length === 0) return false;
    return filteredUnifiedItems.every((item) => selectedSampleIds.has(item.id));
  }, [filteredUnifiedItems, selectedSampleIds]);

  const handleToggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      setSelectedSampleIds((prev) => {
        const next = new Set(prev);
        for (const item of filteredUnifiedItems) {
          next.delete(item.id);
        }
        return next;
      });
      return;
    }
    setSelectedSampleIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredUnifiedItems) {
        next.add(item.id);
      }
      return next;
    });
  };

  const handleDeselectAllSamples = () => {
    setSelectedSampleIds(new Set());
  };

  const handleSmartSelectThreeSamples = () => {
    if (filteredUnifiedItems.length === 0) return;

    const normalizeGroupKey = (item: UnifiedExtractorItem): string => {
      const raw =
        item.wavSample.multisampleName ||
        item.wavSample.instrumentName ||
        item.displayTitle.replace(/\s*[-–_ ]\s*[A-G]#?-?\d+$/i, '');
      return raw.trim().toLowerCase();
    };

    let candidatePool = filteredUnifiedItems;
    if (selectedSampleIds.size >= 1) {
      const firstSelected = filteredUnifiedItems.find((item) => selectedSampleIds.has(item.id));
      if (firstSelected) {
        const groupKey = normalizeGroupKey(firstSelected);
        if (groupKey) {
          const sameGroup = filteredUnifiedItems.filter(
            (item) => normalizeGroupKey(item) === groupKey
          );
          if (sameGroup.length >= 3) {
            candidatePool = sameGroup;
          }
        }
      }
    }

    // Prefer usable long samples when available so key-off clicks aren't chosen over sustained notes
    const substantialPool = candidatePool.filter((item) => item.durationSeconds >= 0.45);
    const activePool = substantialPool.length >= 3 ? substantialPool : candidatePool;

    if (activePool.length <= 3) {
      setSelectedSampleIds(new Set(activePool.map((item) => item.id)));
      return;
    }

    const withMidi = activePool
      .filter((item) => typeof item.wavSample.rootKeyMidi === 'number' && item.wavSample.rootKeyMidi >= 0)
      .slice()
      .sort((a, b) => {
        const midiDiff = (a.wavSample.rootKeyMidi ?? 0) - (b.wavSample.rootKeyMidi ?? 0);
        if (midiDiff !== 0) return midiDiff;
        return b.durationSeconds - a.durationSeconds;
      });

    let picked: UnifiedExtractorItem[] = [];
    if (withMidi.length >= 3) {
      const low = withMidi[0];
      const high = withMidi[withMidi.length - 1];
      const minMidi = low.wavSample.rootKeyMidi ?? 0;
      const maxMidi = high.wavSample.rootKeyMidi ?? 127;
      const targetMidMidi = (minMidi + maxMidi) / 2;

      let midCandidate = withMidi[Math.floor((withMidi.length - 1) / 2)];
      let bestDist = Number.POSITIVE_INFINITY;
      for (let i = 1; i < withMidi.length - 1; i++) {
        const item = withMidi[i];
        const dist = Math.abs((item.wavSample.rootKeyMidi ?? targetMidMidi) - targetMidMidi);
        if (dist < bestDist) {
          bestDist = dist;
          midCandidate = item;
        }
      }

      const unique = new Map<string, UnifiedExtractorItem>();
      unique.set(low.id, low);
      unique.set(midCandidate.id, midCandidate);
      unique.set(high.id, high);
      picked = Array.from(unique.values());
    } else {
      const low = activePool[0];
      const mid = activePool[Math.floor((activePool.length - 1) / 2)];
      const high = activePool[activePool.length - 1];
      const unique = new Map<string, UnifiedExtractorItem>();
      unique.set(low.id, low);
      unique.set(mid.id, mid);
      unique.set(high.id, high);
      picked = Array.from(unique.values());
    }

    setSelectedSampleIds(new Set(picked.map((item) => item.id)));
    const noteSummary = picked
      .map((item) => item.rootKeyLabel || item.displayTitle)
      .join(' · ');
    setStatusMessage({
      type: 'ok',
      text: isAr
        ? `تم الاختيار الذكي لـ ${picked.length} عينات متوازنة (قرار + وسط + جواب): ${noteSummary}`
        : `Smart-selected ${picked.length} balanced samples (Low + Mid + High): ${noteSummary}`,
    });
  };

  const handleBatchSaveSelectedSamples = async () => {
    if (selectedUnifiedItems.length === 0 || isBatchSavingSamples) return;
    setIsBatchSavingSamples(true);
    setBatchSavedNotice(null);
    setBatchSaveProgress({
      current: 0,
      total: selectedUnifiedItems.length,
      fileName: selectedUnifiedItems[0].displayTitle,
    });
    try {
      const result = await batchSaveUnifiedVoiceItems(
        selectedUnifiedItems,
        (current, total, fileName) => {
          setBatchSaveProgress({ current, total, fileName });
        }
      );
      setBatchSavedNotice({
        type: 'ok',
        count: result.savedCount,
        path: result.directoryLabel,
        isNative: result.nativeSaved,
      });
      setStatusMessage({
        type: 'ok',
        text: result.nativeSaved
          ? isAr
            ? `تم حفظ ${result.savedCount} عينة صوتية بنجاح داخل: ${result.directoryLabel}`
            : `Saved ${result.savedCount} WAV sample(s) directly into ${result.directoryLabel}`
          : isAr
          ? `تم تنزيل ${result.savedCount} عينة صوتية (${result.directoryLabel}).`
          : `Downloaded ${result.savedCount} WAV sample(s) (${result.directoryLabel}).`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const errText =
        msg ||
        (isAr
          ? 'تعذر حفظ العينات المحددة في مجلد الهاتف. تأكد من السماح بأذونات التخزين.'
          : 'Failed to save selected WAV files directly to device storage.');
      setBatchSavedNotice({
        type: 'err',
        message: errText,
      });
      setStatusMessage({
        type: 'err',
        text: errText,
      });
    } finally {
      setIsBatchSavingSamples(false);
      setBatchSaveProgress(null);
    }
  };

  const handleExportKmpPackage = async () => {
    if (selectedUnifiedItems.length === 0 || isBatchSavingSamples || isExportingKmpPackage) return;
    setIsExportingKmpPackage(true);
    setBatchSavedNotice(null);
    setBatchSaveProgress({
      current: 0,
      total: Math.min(128, selectedUnifiedItems.length) + 2,
      fileName: '.KMP + .KSF',
    });
    try {
      const result = await exportKorgKmpPackage(
        selectedUnifiedItems.map((item) => item.wavSample),
        unifiedOutcome?.sourceLabel || 'KEYBOARD_MS',
        (current, total, label) => {
          setBatchSaveProgress({ current, total, fileName: label });
        },
        isAr
          ? 'حفظ / مشاركة حزمة (.KMP + .KSF) لـ USB-F'
          : 'Save / Share (.KMP + .KSF) Package for USB-F'
      );

      setBatchSavedNotice({
        type: 'ok',
        count: result.zoneCount,
        path: result.directoryLabel,
        isNative: result.nativeSaved,
        isKmpPackage: true,
        kmpName: result.kmpFileName,
        multisampleTitle: result.multisampleName,
      });
      setStatusMessage({
        type: 'ok',
        text: isAr
          ? `تم تجهيز حزمة ${result.kmpFileName} (${result.zoneCount} منطقة KSF) وحفظها في ${result.directoryLabel} للاستيراد عبر SAMPLING: Import في الأورج.`
          : `Built ${result.kmpFileName} (${result.zoneCount} KSF zones) and saved to ${result.directoryLabel} ready for keyboard SAMPLING: Import.`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      const errText =
        msg ||
        (isAr
          ? 'تعذر بناء أو حفظ الحزمة (.KMP + .KSF).'
          : 'Failed building or saving (.KMP + .KSF) package.');
      setBatchSavedNotice({
        type: 'err',
        message: errText,
      });
      setStatusMessage({
        type: 'err',
        text: errText,
      });
    } finally {
      setIsExportingKmpPackage(false);
      setBatchSaveProgress(null);
    }
  };

  const resolveIndividualSoundWavSample = async (
    snd: IndividualSoundEntry
  ): Promise<ExtractedKorgAudioSample | null> => {
    const cacheKey = `ind_${snd.id}`;
    const cached = extractedSampleCacheRef.current.get(cacheKey);
    if (cached) return cached;

    const res = await extractBestSampleForIndividualSound(snd, sourceSet);
    if (!res.sample) {
      setStatusMessage({
        type: 'warn',
        text: isAr
          ? res.errorAr || `لا توجد عينة PCM خارجية مرتبطة بالصوت ${snd.name}.`
          : res.errorEn || `No external PCM sample linked to ${snd.name}.`,
      });
      return null;
    }
    extractedSampleCacheRef.current.set(cacheKey, res.sample);
    return res.sample;
  };

  const handlePreviewIndividualSoundWav = async (snd: IndividualSoundEntry) => {
    const playKey = `ind_${snd.id}`;
    if (playingSampleId === playKey) {
      stopWavPreview();
      return;
    }
    setBusyWavId(playKey);
    try {
      const sample = await resolveIndividualSoundWavSample(snd);
      if (sample) {
        await playExtractedWavSample(playKey, sample);
      }
    } finally {
      setBusyWavId(null);
    }
  };

  const handleExportIndividualSoundWav = async (snd: IndividualSoundEntry) => {
    const busyKey = `ind_exp_${snd.id}`;
    setBusyWavId(busyKey);
    try {
      const res = await extractBestSampleForIndividualSound(snd, sourceSet);
      if (!res.sample) {
        setStatusMessage({
          type: 'warn',
          text: isAr
            ? res.errorAr || `لا توجد عينة PCM مرتبطة بالصوت ${snd.name}.`
            : res.errorEn || `No linked PCM sample for ${snd.name}.`,
        });
        return;
      }
      extractedSampleCacheRef.current.set(`ind_${snd.id}`, res.sample);
      await handleExportSampleDirectWav(res.sample);
    } finally {
      setBusyWavId(null);
    }
  };

  const filteredExtractorSamples = useMemo(() => {
    if (!pcmExtractorResult) return [];
    return pcmExtractorResult.samples.filter((s) => matchesSampleQuery(s, pcmExtractorSearch));
  }, [pcmExtractorResult, pcmExtractorSearch]);

  const applyLoadedSourceSet = (loaded: LoadedKorgSet) => {
    stopWavPreview();
    extractedSampleCacheRef.current.clear();
    setSourceSet(loaded);
    setSelectedSourcePaths(new Set());
    setSourceSearch('');
    setSourceError(null);

    // Automatically select the first folder tab that actually contains files
    const firstNonEmpty =
      KORG_CANONICAL_FOLDERS.find((folder) => loaded.files.some((f) => f.folder === folder)) ||
      (loaded.files.some((f) => f.folder === 'OTHER') ? 'OTHER' : 'STYLE');
    setSourceFolderTab(firstNonEmpty);

    const hiddenMsg =
      loaded.ignoredHiddenCount > 0
        ? isAr
          ? ` (تم تجاهل ${loaded.ignoredHiddenCount} ملف نظام مخفي)`
          : ` (${loaded.ignoredHiddenCount} hidden metadata files stripped)`
        : '';

    setStatusMessage({
      type: 'ok',
      text: isAr
        ? `تم فتح ${loaded.setName}: ${loaded.files.length} ملف حقيقي (${formatFileSize(loaded.totalBytes)})${hiddenMsg}.`
        : `Opened ${loaded.setName}: ${loaded.files.length} real files (${formatFileSize(loaded.totalBytes)})${hiddenMsg}.`,
    });
  };

  const handleOpenFolderViaPicker = async () => {
    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    };

    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await win.showDirectoryPicker({ mode: 'read' });
        setIsLoadingSource(true);
        setSourceError(null);
        const loaded = await readSetFromDirectoryHandle(dirHandle);
        applyLoadedSourceSet(loaded);
        setIsLoadingSource(false);
        return;
      } catch (err) {
        setIsLoadingSource(false);
        if (err instanceof DOMException && err.name === 'AbortError') return;
      }
    }
    bankFilesInputRef.current?.click();
  };

  const handleFileListSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setIsLoadingSource(true);
    setSourceError(null);
    try {
      const loaded = await readSetFromFileList(files);
      applyLoadedSourceSet(loaded);
    } catch (err) {
      setSourceError(
        err instanceof Error
          ? err.message
          : isAr
          ? 'تعذر قراءة مجلد السيت أو ملف الأرشيف. تأكد من اختيار مجلد .SET أو ملف .ZIP صالح.'
          : 'Failed to read .SET folder or .ZIP archive.'
      );
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleZipSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const file = files[0];
    setIsLoadingSource(true);
    setSourceError(null);
    try {
      const loaded = await readSetFromZip(file);
      applyLoadedSourceSet(loaded);
    } catch (err) {
      setSourceError(
        err instanceof Error
          ? err.message
          : isAr
          ? 'تعذر فك وقراءة ملف .ZIP. تأكد أنه يحتوي ملفات سيت حقيقية.'
          : 'Failed to open .ZIP archive. Ensure it contains valid set files.'
      );
    } finally {
      setIsLoadingSource(false);
    }
  };

  const handleDropSource = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const dtFiles = e.dataTransfer?.files;
    if (dtFiles && dtFiles.length === 1 && /\.zip$/i.test(dtFiles[0].name)) {
      await handleZipSelected(dtFiles);
      return;
    }

    const items = e.dataTransfer?.items;
    if (items && items.length > 0) {
      const collected: Array<{ relativePath: string; file: File }> = [];
      const walkEntry = async (entry: FileSystemEntry, prefix: string): Promise<void> => {
        if (entry.isFile) {
          await new Promise<void>((resolve) => {
            (entry as FileSystemFileEntry).file(
              (file) => {
                collected.push({ relativePath: `${prefix}${file.name}`, file });
                resolve();
              },
              () => resolve()
            );
          });
        } else if (entry.isDirectory) {
          const reader = (entry as FileSystemDirectoryEntry).createReader();
          const children: FileSystemEntry[] = [];
          while (true) {
            const batch = await new Promise<FileSystemEntry[]>((resolve) =>
              reader.readEntries(resolve, () => resolve([]))
            );
            if (batch.length === 0) break;
            children.push(...batch);
          }
          for (const child of children) {
            await walkEntry(child, `${prefix}${entry.name}/`);
          }
        }
      };

      setIsLoadingSource(true);
      setSourceError(null);
      try {
        for (let i = 0; i < items.length; i++) {
          const entry = items[i].webkitGetAsEntry?.();
          if (entry) await walkEntry(entry, '');
        }
        if (collected.length > 0) {
          const { readSetFromRawEntries } = await import('../services/korgSetEngine');
          const loaded = await readSetFromRawEntries(collected, collected[0].relativePath.split('/')[0] || 'DROPPED_SET', 'folder');
          applyLoadedSourceSet(loaded);
          return;
        }
      } catch (err) {
        setSourceError(err instanceof Error ? err.message : 'Failed reading dropped files');
      } finally {
        setIsLoadingSource(false);
      }
    }

    if (dtFiles && dtFiles.length > 0) {
      await handleFileListSelected(dtFiles);
    }
  };

  // Source folder counts & visible rows
  const sourceFolderCounts = useMemo(() => {
    const counts: Record<KorgFolderName | 'OTHER', number> = {
      STYLE: 0,
      SOUND: 0,
      PERFORM: 0,
      PAD: 0,
      MULTISMP: 0,
      PCM: 0,
      GLOBAL: 0,
      OTHER: 0,
    };
    if (!sourceSet) return counts;
    for (const f of sourceSet.files) {
      counts[f.folder] = (counts[f.folder] || 0) + 1;
    }
    return counts;
  }, [sourceSet]);

  const visibleSourceFiles = useMemo(() => {
    if (!sourceSet) return [];
    const q = sourceSearch.trim().toLowerCase();
    return sourceSet.files.filter((f) => {
      if (f.folder !== sourceFolderTab) return false;
      if (!q) return true;
      return f.fileName.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q);
    });
  }, [sourceSet, sourceFolderTab, sourceSearch]);

  // Target stats, visible rows, and header patch preview
  const targetStats = useMemo(
    () => computeTargetSetStats(targetSet, targetModel),
    [targetSet, targetModel]
  );

  const visibleTargetFiles = useMemo(() => {
    const q = targetSearch.trim().toLowerCase();
    return targetSet.files.filter((f) => {
      if (f.folder !== targetFolderTab) return false;
      if (!q) return true;
      return f.fileName.toLowerCase().includes(q) || f.relativePath.toLowerCase().includes(q);
    });
  }, [targetSet, targetFolderTab, targetSearch]);

  const headerPatchReports = useMemo(
    () => previewHeaderPatches(targetSet, targetModel),
    [targetSet, targetModel]
  );

  const pushUndoSnapshot = (snapshot: TargetKorgSet) => {
    setUndoStack((prev) => [...prev.slice(-19), snapshot]);
  };

  const handleCreateNewSet = () => {
    if (targetSet.files.length > 0) {
      pushUndoSnapshot(targetSet);
    }
    const baseName = `NEW_${KORG_TARGET_MODELS[targetModel].headerTag.toUpperCase()}.SET`;
    setTargetSet(createEmptyTargetSet(baseName));
    setTargetFolderTab('STYLE');
    setStatusMessage({
      type: 'ok',
      text: isAr
        ? `تم إنشاء سيت جديد فارغ (${baseName}). افتح أي سيت من المصدر وانسخ الإيقاعات والأصوات إليه.`
        : `Created empty target SET (${baseName}). Load any source SET and copy items into it.`,
    });
  };

  const handleCopyPathsToTarget = (pathsToCopy: string[]) => {
    if (!sourceSet || pathsToCopy.length === 0) return;

    pushUndoSnapshot(targetSet);
    const { nextTarget, summary } = copyItemsIntoTargetSet(
      targetSet,
      sourceSet,
      pathsToCopy,
      includeDependencies
    );
    setTargetSet(nextTarget);

    // Switch target tab to match first copied primary file if target tab is empty
    const firstCopied = sourceSet.files.find((f) => f.relativePath === pathsToCopy[0]);
    if (firstCopied) {
      setTargetFolderTab(firstCopied.folder);
    }

    const parts: string[] = [];
    parts.push(
      isAr
        ? `تم نسخ ${summary.copiedPrimaryCount} ملف`
        : `Copied ${summary.copiedPrimaryCount} file(s)`
    );
    if (summary.copiedKmpCount > 0 || summary.copiedPcmCount > 0) {
      parts.push(
        isAr
          ? `+ ${summary.copiedKmpCount} MULTISMP و ${summary.copiedPcmCount} PCM`
          : `+ ${summary.copiedKmpCount} MULTISMP & ${summary.copiedPcmCount} PCM`
      );
    }
    if (summary.reusedDuplicateDepsCount > 0) {
      parts.push(
        isAr
          ? `(تم تفادي تكرار ${summary.reusedDuplicateDepsCount} عينة موجودة)`
          : `(${summary.reusedDuplicateDepsCount} duplicate deps deduplicated)`
      );
    }
    if (summary.renamedCollisions.length > 0) {
      const sampleRename = summary.renamedCollisions
        .slice(0, 2)
        .map((r) => `${r.from.split('/').pop()} → ${r.to.split('/').pop()}`)
        .join(', ');
      parts.push(
        isAr
          ? `· إعادة تسمية تلقائية لمنع الاستبدال: ${sampleRename}`
          : `· Auto-renamed collisions: ${sampleRename}`
      );
    }

    setStatusMessage({
      type: 'ok',
      text: parts.join(' '),
    });
  };

  const handleDeleteTargetFile = (relativePath: string) => {
    pushUndoSnapshot(targetSet);
    setTargetSet((prev) => deleteFileFromTargetSet(prev, relativePath));
    setStatusMessage({
      type: 'ok',
      text: isAr
        ? `تم حذف ${relativePath} من السيت الهدف (يمكنك التراجع عبر Undo).`
        : `Deleted ${relativePath} from target SET (Undo available).`,
    });
  };

  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const previous = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    setTargetSet(previous);
    setStatusMessage({
      type: 'ok',
      text: isAr ? 'تم التراجع واسترجاع الحالة السابقة للسيت الهدف.' : 'Restored previous target SET state.',
    });
  };

  const toggleSourcePathSelection = (relativePath: string) => {
    setSelectedSourcePaths((prev) => {
      const next = new Set(prev);
      if (next.has(relativePath)) next.delete(relativePath);
      else next.add(relativePath);
      return next;
    });
  };

  const handleSelectAllVisibleSource = () => {
    setSelectedSourcePaths((prev) => {
      const next = new Set(prev);
      visibleSourceFiles.forEach((f) => next.add(f.relativePath));
      return next;
    });
  };

  const handleClearVisibleSource = () => {
    setSelectedSourcePaths((prev) => {
      const next = new Set(prev);
      visibleSourceFiles.forEach((f) => next.delete(f.relativePath));
      return next;
    });
  };

  const filteredInspectorSounds = useMemo(() => {
    if (!soundInspection) return [];
    const q = soundInspectorSearch.trim().toLowerCase();
    if (!q) return soundInspection.sounds;
    return soundInspection.sounds.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.locationLabel.toLowerCase().includes(q) ||
        String(s.programNumber).includes(q)
    );
  }, [soundInspection, soundInspectorSearch]);

  const handleOpenSoundInspector = (entry: KorgSetFileEntry) => {
    const result = inspectIndividualSoundsInBinaryFile(entry, sourceSet);
    setSoundInspection(result);
    setSelectedIndividualSoundIds(new Set());
    setSoundInspectorSearch('');
  };

  const toggleIndividualSoundSelection = (soundId: string) => {
    setSelectedIndividualSoundIds((prev) => {
      const next = new Set(prev);
      if (next.has(soundId)) next.delete(soundId);
      else next.add(soundId);
      return next;
    });
  };

  const handleCopySelectedIndividualSounds = () => {
    if (!sourceSet || !soundInspection || selectedIndividualSoundIds.size === 0) return;

    pushUndoSnapshot(targetSet);
    const selectedIds = Array.from(selectedIndividualSoundIds);
    const { nextTarget, summary } = copyIndividualSoundsIntoTargetSet(
      targetSet,
      sourceSet,
      soundInspection,
      selectedIds,
      includeDependencies
    );
    setTargetSet(nextTarget);
    setTargetFolderTab(soundInspection.entry.folder);

    const parts: string[] = [];
    parts.push(
      isAr
        ? `تم نسخ ${selectedIds.length} صوتاً فردياً من ${soundInspection.entry.fileName}`
        : `Copied ${selectedIds.length} individual sound(s) from ${soundInspection.entry.fileName}`
    );
    if (summary.copiedKmpCount > 0 || summary.copiedPcmCount > 0) {
      parts.push(
        isAr
          ? `+ ${summary.copiedKmpCount} MULTISMP و ${summary.copiedPcmCount} PCM مرتبطة بها`
          : `+ ${summary.copiedKmpCount} linked MULTISMP & ${summary.copiedPcmCount} PCM`
      );
    }
    if (summary.reusedDuplicateDepsCount > 0) {
      parts.push(
        isAr
          ? `(تفادي تكرار ${summary.reusedDuplicateDepsCount} عينة موجودة)`
          : `(${summary.reusedDuplicateDepsCount} existing samples reused)`
      );
    }

    setStatusMessage({
      type: 'ok',
      text: parts.join(' '),
    });
    setSoundInspection(null);
    setSelectedIndividualSoundIds(new Set());
  };

  const handleWriteDirectToDisk = async () => {
    if (targetSet.files.length === 0) {
      setStatusMessage({
        type: 'warn',
        text: isAr ? 'السيت الهدف فارغ! انسخ ملفاً واحداً على الأقل أولاً.' : 'Target SET is empty.',
      });
      return;
    }

    if (isCapacitorNativePlatform()) {
      try {
        setIsExporting(true);
        setExportProgress({ current: 0, total: targetSet.files.length, file: '' });
        const res = await writeTargetSetFolderNative(
          targetSet,
          targetModel,
          (current, total, file) => setExportProgress({ current, total, file }),
          isAr ? 'مشاركة وحفظ مجلد السيت .SET' : 'Share & Save .SET Folder'
        );
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم حفظ مجلد السيت كاملاً (${res.writtenFiles} ملفاً حقيقياً) في المسار: ${res.fullPathLabel} (تحديث ترويسة ${res.patchedCount} ملف) وفتح نافذة المشاركة.`
            : `Saved complete .SET folder (${res.writtenFiles} real files) at: ${res.fullPathLabel} (${res.patchedCount} headers patched) and opened share sheet.`,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        if (!/cancel|abort/i.test(msg)) {
          setStatusMessage({
            type: 'err',
            text:
              msg ||
              (isAr
                ? 'تعذر حفظ مجلد .SET في ذاكرة الهاتف. جرّب تصدير .SET.ZIP.'
                : 'Failed saving .SET folder to Android storage; try Export .SET.ZIP.'),
          });
        }
      } finally {
        setIsExporting(false);
        setExportProgress(null);
      }
      return;
    }

    const win = window as unknown as {
      showDirectoryPicker?: (opts?: { mode?: 'read' | 'readwrite' }) => Promise<FileSystemDirectoryHandle>;
    };
    if (typeof win.showDirectoryPicker === 'function') {
      try {
        const dirHandle = await win.showDirectoryPicker({ mode: 'readwrite' });
        setIsExporting(true);
        setExportProgress({ current: 0, total: targetSet.files.length, file: '' });
        const res = await writeTargetSetToDirectoryHandle(
          targetSet,
          targetModel,
          dirHandle,
          (current, total, file) => setExportProgress({ current, total, file })
        );
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم حفظ مجلد ${res.rootName} (${res.writtenFiles} ملفاً حقيقياً) مباشرة في القرص المختار (تعديل ترويسة ${res.patchedCount} ملف).`
            : `Wrote ${res.rootName} (${res.writtenFiles} real files) directly to selected drive (${res.patchedCount} headers patched).`,
        });
      } catch (err) {
        if (!(err instanceof DOMException && err.name === 'AbortError')) {
          setStatusMessage({
            type: 'err',
            text:
              err instanceof Error
                ? err.message
                : isAr
                ? 'تعذر الكتابة المباشرة للمجلد. استخدم زر تصدير .SET.ZIP.'
                : 'Direct folder write blocked; use .SET.ZIP export.',
          });
        }
      } finally {
        setIsExporting(false);
        setExportProgress(null);
      }
      return;
    }

    setStatusMessage({
      type: 'warn',
      text: isAr
        ? 'المتصفح الحالي لا يدعم الكتابة المباشرة للمجلدات؛ استخدم زر "تصدير .SET.ZIP".'
        : 'Current browser does not support showDirectoryPicker write mode; use Export .SET.ZIP.',
    });
  };

  const handleExportZip = async () => {
    if (targetSet.files.length === 0) {
      setStatusMessage({
        type: 'warn',
        text: isAr ? 'السيت الهدف فارغ! انسخ ملفاً واحداً على الأقل قبل التصدير.' : 'Target SET is empty.',
      });
      return;
    }

    setIsExporting(true);
    try {
      if (isCapacitorNativePlatform()) {
        const res = await exportTargetSetZipNative(
          targetSet,
          targetModel,
          isAr ? 'حفظ / مشاركة ملف .SET.ZIP (OTG / ZArchiver)' : 'Save / Share .SET.ZIP'
        );
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم حفظ ${res.filename} في Cache (${res.totalFiles} ملف · تحديث ${res.patchedCount} ترويسة) وفتح نافذة الحفظ/المشاركة.`
            : `Saved ${res.filename} to Cache (${res.totalFiles} files · ${res.patchedCount} headers patched) and opened share sheet.`,
        });
      } else {
        const { blob, filename, patchedCount, totalFiles } = await buildTargetSetZipBlob(targetSet, targetModel);
        triggerWebBlobDownload(blob, filename);
        setStatusMessage({
          type: 'ok',
          text: isAr
            ? `تم تصدير ${filename} بنجاح (${totalFiles} ملف · تحديث ترويسة ${patchedCount} ملف لموديل ${KORG_TARGET_MODELS[targetModel].name}).`
            : `Exported ${filename} (${totalFiles} files · ${patchedCount} headers patched for ${KORG_TARGET_MODELS[targetModel].name}).`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'ZIP export failed';
      if (!/cancel|abort/i.test(msg)) {
        setStatusMessage({
          type: 'err',
          text: msg,
        });
      }
    } finally {
      setIsExporting(false);
    }
  };

  const renderHeaderInspector = (entry: KorgSetFileEntry) => {
    const isExpanded = expandedHeaderPath === entry.id;
    const { patchedBytes, report } = patchKorgHeaderFirst32Bytes(entry, targetModel);
    void patchedBytes;

    return (
      <div className="mt-1.5 pt-1.5 text-[11px] font-mono text-neutral-300 space-y-1">
        <div className="flex flex-wrap items-center justify-between gap-2 text-neutral-400">
          <span>
            Magic: <strong className="text-[#BAE6FD]">{entry.header.magic}</strong>
            {entry.header.detectedModelHint ? ` · ${entry.header.detectedModelHint}` : ''}
          </span>
          <button
            type="button"
            onClick={() => setExpandedHeaderPath(isExpanded ? null : entry.id)}
            className="text-[#7DD3FC] hover:text-[#BAE6FD] underline underline-offset-2 text-[10px] whitespace-nowrap"
          >
            {isExpanded
              ? isAr
                ? 'إخفاء 32B Header'
                : 'Hide 32B Header'
              : isAr
              ? 'فحص 32B Header'
              : 'Inspect 32B Header'}
          </button>
        </div>
        {isExpanded && (
          <div className="bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-lg p-2 space-y-1 overflow-x-auto">
            <div className="text-[10px] text-neutral-400">
              {isAr ? 'أول 32 بايت (Original Hex):' : 'First 32 Bytes (Original Hex):'}
            </div>
            <div className="text-[10px] text-[#BAE6FD]/90 break-all">{report.beforeHex}</div>
            {report.wasPatched && (
              <>
                <div className="text-[10px] text-emerald-400 pt-1">
                  {isAr
                    ? `بعد تحديث التوقيع لـ ${KORG_TARGET_MODELS[targetModel].name}:`
                    : `After patching for ${KORG_TARGET_MODELS[targetModel].name}:`}
                </div>
                <div className="text-[10px] text-emerald-300 break-all">{report.afterHex}</div>
              </>
            )}
            <div className="text-[10px] text-neutral-500">{report.note}</div>
          </div>
        )}
      </div>
    );
  };

  const selectedModelSpec = KORG_TARGET_MODELS[targetModel];
  const isNativeAndroid = isCapacitorNativePlatform();
  const canUseWebDirPickerWrite =
    typeof window !== 'undefined' &&
    typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
  const canWriteDirectFolder = isNativeAndroid || canUseWebDirPickerWrite;

  return (
    <div className="space-y-4">
      {/* Hidden Real Bank / Set File Inputs (No webkitdirectory for Android WebView compatibility) */}
      <input
        ref={bankFilesInputRef}
        type="file"
        multiple
        accept=".sty,.pcg,.prf,.pad,.kmp,.pcm,.set,.zip"
        onChange={(e) => {
          handleFileListSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={(e) => {
          handleZipSelected(e.target.files);
          e.target.value = '';
        }}
        className="hidden"
      />
      <input
        ref={extractorFilesInputRef}
        type="file"
        multiple
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          handleExtractorFilesSelected(picked);
        }}
        className="hidden"
      />
      <input
        ref={extractorZipInputRef}
        type="file"
        accept=".zip,.ppf,application/zip,application/x-zip-compressed,application/octet-stream"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          handleExtractorFilesSelected(picked);
        }}
        className="hidden"
      />
      <input
        ref={cutterFileInputRef}
        type="file"
        accept="audio/*,video/*,.mp3,.wav,.m4a,.aac,.ogg,.mp4,.mov,.m4v,.3gp"
        onChange={(e) => {
          const picked = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = '';
          handleCutterFileSelected(picked);
        }}
        className="hidden"
      />

      {/* Ice Cyan & Metallic Silver Two-Panel Switcher */}
      <div className="oled-metal-panel rounded-2xl p-1.5 grid grid-cols-1 sm:grid-cols-2 gap-2 shadow-xl">
        <button
          type="button"
          onClick={() => {
            stopWavPreview();
            setPaWorkspaceTab('manager');
          }}
          className={`px-4 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-all active-press ${
            paWorkspaceTab === 'manager'
              ? 'hardware-keycap-gold text-[#0B0D12] shadow-lg'
              : 'bg-[#050507] hover:bg-[#141418] text-[#BAE6FD]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
          }`}
        >
          <HardDrive className="w-4 h-4 shrink-0" />
          <span>{isAr ? 'مدير السيتات والبنوك' : 'Pa Set & Bank Manager'}</span>
        </button>

        <button
          type="button"
          onClick={() => {
            stopWavPreview();
            setPaWorkspaceTab('extractor');
          }}
          className={`px-4 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-all active-press ${
            paWorkspaceTab === 'extractor'
              ? 'hardware-keycap-gold text-[#0B0D12] shadow-lg'
              : 'bg-[#050507] hover:bg-[#141418] text-[#BAE6FD]/85 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
          }`}
        >
          <FileAudio className="w-4 h-4 shrink-0" />
          <span>
            {isAr
              ? 'مستخرج الأصوات WAV ومقصّ الدورة'
              : 'Voices WAV Extractor & Loop Cutter'}
          </span>
        </button>
      </div>

      {paWorkspaceTab === 'manager' && (
        <>
      {/* Top Ice Cyan & Dark Slate Toolbar */}
      <section className="oled-metal-panel rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3">
          <div>
            <h2 className="text-lg sm:text-xl font-black text-[#BAE6FD] flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-[#38BDF8] shrink-0" />
              <span>{isAr ? 'مدير السيتات والبنوك الشامل — Set Manager' : 'Universal Set Manager — Binary Bank Engine'}</span>
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              {isAr
                ? 'قراءة ودمج وتعديل ملفات السيت (.STY / .PCG / .PRF / .PAD / .KMP / .PCM / .ZIP) وحفظها أو تصديرها.'
                : 'Read, merge, edit, inspect headers, and write real .SET bank files & .ZIP archives.'}
            </p>
          </div>

          {/* Primary Real Action Controls */}
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isLoadingSource}
              onClick={() => bankFilesInputRef.current?.click()}
              className="hardware-keycap-gold active-press px-3.5 py-2.5 rounded-xl text-[#0B0D12] font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4 shrink-0" />
              <span>
                {isLoadingSource
                  ? isAr
                    ? 'جاري القراءة...'
                    : 'Reading...'
                  : isAr
                  ? 'فتح بنوك وملفات سيت'
                  : 'Select .SET / Bank Files'}
              </span>
            </button>

            {canUseWebDirPickerWrite && (
              <button
                type="button"
                disabled={isLoadingSource}
                onClick={handleOpenFolderViaPicker}
                className="hardware-keycap-dark active-press px-3.5 py-2.5 rounded-xl text-[#BAE6FD] font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <Layers className="w-4 h-4 text-[#38BDF8] shrink-0" />
                <span>{isAr ? 'استعراض المجلد (OTG)' : 'Browse Folder (OTG)'}</span>
              </button>
            )}

            <button
              type="button"
              disabled={isLoadingSource}
              onClick={() => zipInputRef.current?.click()}
              className="hardware-keycap-dark active-press px-3.5 py-2.5 rounded-xl text-[#BAE6FD] font-bold text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <FileArchive className="w-4 h-4 text-[#38BDF8] shrink-0" />
              <span>{isAr ? 'فتح ملف .ZIP' : 'Open .ZIP'}</span>
            </button>

            <button
              type="button"
              onClick={handleCreateNewSet}
              className="px-3.5 py-2.5 rounded-xl bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 active-press"
            >
              <FolderPlus className="w-4 h-4 shrink-0 text-[#38BDF8]" />
              <span>{isAr ? '+ إنشاء سيت جديد (.SET)' : '+ Create New .SET'}</span>
            </button>
          </div>
        </div>

        {/* Target Model & Real 256 MB RAM Capacity Progress Card */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-center">
          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-bold text-slate-400 block">
              {isAr ? 'اسم السيت الجديد (.SET)' : 'Target .SET Folder Name'}
            </label>
            <input
              type="text"
              value={targetSet.setName}
              onChange={(e) =>
                setTargetSet((prev) => ({ ...prev, setName: e.target.value }))
              }
              onBlur={(e) =>
                setTargetSet((prev) => ({
                  ...prev,
                  setName: normalizeSetName(e.target.value),
                }))
              }
              dir="ltr"
              className="w-full px-3 py-2 rounded-xl bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-[#BAE6FD] font-mono text-xs focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
            />
          </div>

          <div className="md:col-span-4 space-y-1">
            <label className="text-[11px] font-bold text-slate-400 block">
              {isAr ? 'موديل الأورج المستهدف (ترويسة + ذاكرة RAM)' : 'Target Keyboard Model (Header & RAM)'}
            </label>
            <select
              value={targetModel}
              onChange={(e) => setTargetModel(e.target.value as KorgTargetModelId)}
              className="w-full px-3 py-2 rounded-xl bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-[#BAE6FD] font-bold text-xs focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
            >
              {MODEL_ORDER.map((id) => {
                const spec = KORG_TARGET_MODELS[id];
                return (
                  <option key={id} value={id}>
                    {spec.ramCompressedMb && spec.maxSamples
                      ? isAr
                        ? `${spec.name} (${spec.ramMb} MB / ${spec.ramCompressedMb} MB مضغوط · ${spec.maxSamples} سامبل)`
                        : `${spec.name} (${spec.ramMb} MB / ${spec.ramCompressedMb} MB compressed · ${spec.maxSamples} samples)`
                      : `${spec.name} (${spec.ramMb} MB RAM)`}
                  </option>
                );
              })}
            </select>
          </div>

          <div className="md:col-span-4 rounded-xl bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.88)] p-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] gap-2">
              <span className="font-bold text-slate-200 flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
                <span>
                  {isAr
                    ? `ذاكرة الرام (${targetStats.ramCapacityMb} MB)`
                    : `RAM Capacity (${targetStats.ramCapacityMb} MB)`}
                </span>
              </span>
              <span
                dir="ltr"
                className={`font-mono tabular-nums font-black ${
                  targetStats.exceedsRam ? 'text-rose-400' : 'text-[#BAE6FD]'
                }`}
              >
                {targetStats.ramUsedMb.toFixed(2)} MB / {targetStats.ramCapacityMb} MB
              </span>
            </div>
            <div className="h-3 w-full rounded-full bg-[#0B0B0E] shadow-[inset_0_1px_4px_rgba(0,0,0,0.9)] overflow-hidden">
              <div
                className={`h-full transition-all duration-200 ${
                  targetStats.exceedsRam || targetStats.exceedsSamples
                    ? 'bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.75)]'
                    : targetStats.ramPercent > 80
                    ? 'bg-gradient-to-r from-[#38BDF8] to-[#F8FAFC]'
                    : 'bg-gradient-to-r from-[#0284C7] via-[#38BDF8] to-[#E2E8F0]'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, targetStats.ramPercent))}%` }}
              />
            </div>
            <div className="text-[10px] text-slate-400 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 font-mono tabular-nums">
              <span className={targetStats.exceedsRam || targetStats.exceedsSamples ? 'text-rose-400 font-bold' : ''}>
                {targetStats.exceedsRam
                  ? isAr
                    ? `تحذير: يتجاوز سعة ${selectedModelSpec.name} (${targetStats.ramCapacityMb} MB)!`
                    : `Warning: Exceeds ${selectedModelSpec.name} (${targetStats.ramCapacityMb} MB)!`
                  : targetStats.exceedsSamples
                  ? isAr
                    ? `تحذير: يتجاوز حد ${targetStats.maxSamples} سامبل لـ ${selectedModelSpec.name}!`
                    : `Warning: Exceeds ${targetStats.maxSamples} sample limit!`
                  : isAr
                  ? `المتبقي: ${Math.max(0, targetStats.ramCapacityMb - targetStats.ramUsedMb).toFixed(2)} MB`
                  : `Free: ${Math.max(0, targetStats.ramCapacityMb - targetStats.ramUsedMb).toFixed(2)} MB`}
              </span>
              {targetStats.maxSamples !== null && (
                <span className={targetStats.exceedsSamples ? 'text-rose-400 font-bold' : 'text-[#7DD3FC]'}>
                  {isAr
                    ? `السامبلات: ${targetStats.samplesCount} / ${targetStats.maxSamples}`
                    : `Samples: ${targetStats.samplesCount} / ${targetStats.maxSamples}`}
                </span>
              )}
              <span className="text-[#E2E8F0] font-black">{targetStats.ramPercent.toFixed(1)}%</span>
            </div>
            {selectedModelSpec.ramSummaryAr && (
              <div className="text-[10px] text-[#7DD3FC]/90 font-bold">
                {isAr ? selectedModelSpec.ramSummaryAr : selectedModelSpec.ramSummaryEn}
              </div>
            )}
          </div>
        </div>

        {/* Status / Error Banner */}
        {(sourceError || statusMessage) && (
          <div
            className={`p-3 rounded-xl text-xs flex items-start justify-between gap-2 ${
              sourceError || statusMessage?.type === 'err'
                ? 'bg-rose-950/50 ring-1 ring-rose-500/50 text-rose-200'
                : statusMessage?.type === 'warn'
                ? 'bg-[#38BDF8]/15 ring-1 ring-[#38BDF8]/45 text-[#BAE6FD]'
                : 'bg-emerald-950/40 ring-1 ring-emerald-500/40 text-emerald-200'
            }`}
          >
            <div className="flex items-start gap-2">
              {sourceError || statusMessage?.type === 'err' || statusMessage?.type === 'warn' ? (
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <span>{sourceError || statusMessage?.text}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setSourceError(null);
                setStatusMessage(null);
              }}
              className="text-neutral-400 hover:text-white shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </section>

      {/* Dual-Pane Workstation: Left = Source Set Explorer, Right = Target New .SET Builder */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-stretch">
        {/* LEFT PANE: Source SET Explorer */}
        <section
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDropSource}
          className="retina-gold-card rounded-2xl p-4 flex flex-col justify-between space-y-3"
        >
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
              <div>
                <h3 className="text-sm font-black text-[#BAE6FD]">
                  {isAr ? '1. السيت المصدر (قراءة حقيقية)' : '1. Source .SET Explorer'}
                </h3>
                {sourceSet ? (
                  <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                    {sourceSet.setName} · {sourceSet.files.length} {isAr ? 'ملف' : 'files'} ·{' '}
                    {formatFileSize(sourceSet.totalBytes)}
                  </div>
                ) : (
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {isAr
                      ? 'افتح سيتاً تلو الآخر لدمجها في السيت الهدف'
                      : 'Open sets sequentially to merge into Target'}
                  </div>
                )}
              </div>

              {sourceSet && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[#BAE6FD] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeDependencies}
                    onChange={(e) => setIncludeDependencies(e.target.checked)}
                    className="accent-[#38BDF8] w-3.5 h-3.5"
                  />
                  <span>
                    {isAr ? 'نسخ MULTISMP و PCM تلقائياً' : 'Auto-copy MULTISMP & PCM'}
                  </span>
                </label>
              )}
            </div>

            {sourceSet ? (
              <>
                {/* Source Subdirectory Tabs */}
                <div className="flex flex-wrap gap-1.5">
                  {[...KORG_CANONICAL_FOLDERS, ...(sourceFolderCounts.OTHER > 0 ? (['OTHER'] as const) : [])].map(
                    (folder) => {
                      const count = sourceFolderCounts[folder] || 0;
                      const active = sourceFolderTab === folder;
                      return (
                        <button
                          key={folder}
                          type="button"
                          onClick={() => setSourceFolderTab(folder)}
                          className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                            active
                              ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_10px_rgba(56,189,248,0.4)]'
                              : 'bg-[#050507] text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:bg-[#121218]'
                          }`}
                        >
                          {folder} ({count})
                        </button>
                      );
                    }
                  )}
                </div>

                {/* Search & Select All */}
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                    <input
                      type="text"
                      value={sourceSearch}
                      onChange={(e) => setSourceSearch(e.target.value)}
                      placeholder={
                        isAr
                          ? `بحث داخل ${sourceFolderTab}...`
                          : `Filter ${sourceFolderTab}...`
                      }
                      className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={handleSelectAllVisibleSource}
                    disabled={visibleSourceFiles.length === 0}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#14141A] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[11px] font-bold text-slate-200 disabled:opacity-40 whitespace-nowrap"
                  >
                    {isAr ? 'تحديد الكل' : 'Select All'}
                  </button>
                  <button
                    type="button"
                    onClick={handleClearVisibleSource}
                    disabled={selectedSourcePaths.size === 0}
                    className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#14141A] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[11px] font-bold text-slate-400 hover:text-white disabled:opacity-40 whitespace-nowrap"
                  >
                    {isAr ? 'إلغاء' : 'Clear'}
                  </button>
                </div>

                {/* Real Source Files List */}
                <div
                  className="max-h-[380px] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
                  style={{ touchAction: 'pan-y' }}
                >
                  {visibleSourceFiles.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500 bg-[#050507]/75 shadow-[inset_0_2px_10px_rgba(0,0,0,0.8)] rounded-xl">
                      {isAr
                        ? `لا توجد ملفات حقيقية في مجلد ${FOLDER_LABELS[sourceFolderTab].ar} داخل هذا السيت.`
                        : `No real files inside ${sourceFolderTab} in this SET.`}
                    </div>
                  ) : (
                    visibleSourceFiles.map((file) => {
                      const isChecked = selectedSourcePaths.has(file.relativePath);
                      return (
                        <div
                          key={file.id}
                          className={`p-2.5 rounded-xl transition-colors ${
                            isChecked
                              ? 'bg-[#38BDF8]/12 ring-1 ring-[#38BDF8]/55'
                              : 'bg-[#050507]/90 hover:bg-[#0D0E14] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => toggleSourcePathSelection(file.relativePath)}
                              className="flex items-center gap-2.5 text-start min-w-0 flex-1"
                            >
                              <span
                                className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                                  isChecked
                                    ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_8px_rgba(56,189,248,0.45)]'
                                    : 'bg-[#0B0B0E] shadow-[inset_0_1px_3px_rgba(0,0,0,0.9)] ring-1 ring-white/15'
                                }`}
                              >
                                {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                              </span>
                              <div className="min-w-0">
                                <div className="text-xs font-bold text-white truncate" dir="ltr">
                                  {file.fileName}
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                                  {file.relativePath} · {formatFileSize(file.sizeBytes)}
                                  {file.header.isPa4xCompressedOrEncrypted && (
                                    <span className="text-[#BAE6FD]"> · Pa4X Compressed</span>
                                  )}
                                </div>
                              </div>
                            </button>

                            <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0">
                              {(file.folder === 'SOUND' ||
                                file.folder === 'PERFORM' ||
                                file.ext === 'PCG' ||
                                file.ext === 'PRF' ||
                                file.ext === 'KST') && (
                                <button
                                  type="button"
                                  onClick={() => handleOpenSoundInspector(file)}
                                  className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.2)] text-[#BAE6FD] font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                                >
                                  <Music2 className="w-3 h-3" />
                                  <span>
                                    {isAr ? 'استعراض الأصوات بالداخل' : 'Inspect Individual Sounds'}
                                  </span>
                                </button>
                              )}

                              {(file.folder === 'PCM' ||
                                file.folder === 'MULTISMP' ||
                                file.ext === 'PCM' ||
                                file.ext === 'KMP' ||
                                file.ext === 'KSF') && (
                                <>
                                  <button
                                    type="button"
                                    disabled={busyWavId === `entry_${file.id}`}
                                    onClick={() => handlePreviewEntryWav(file)}
                                    className={`px-2.5 py-1.5 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                                      playingSampleId === `entry_${file.id}`
                                        ? 'bg-emerald-500/25 ring-1 ring-emerald-400/75 text-emerald-200'
                                        : 'bg-sky-500/15 hover:bg-sky-500/30 shadow-[inset_0_1px_0_rgba(56,189,248,0.25)] text-sky-200'
                                    } disabled:opacity-50`}
                                    title={isAr ? 'استماع للعينات الحقيقية المستخرجة' : 'Preview extracted real WAV audio'}
                                  >
                                    {playingSampleId === `entry_${file.id}` ? (
                                      <Square className="w-3 h-3 fill-current" />
                                    ) : (
                                      <Play className="w-3 h-3 fill-current" />
                                    )}
                                    <span>
                                      {playingSampleId === `entry_${file.id}`
                                        ? isAr
                                          ? 'إيقاف'
                                          : 'Stop'
                                        : isAr
                                        ? 'استماع'
                                        : 'Listen'}
                                    </span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busyWavId === `extract_${file.id}`}
                                    onClick={() => handleOpenPcmExtractorModal(file)}
                                    className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(52,211,153,0.22)] text-emerald-300 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                                    title={isAr ? 'استعراض واستخراج كل عينات WAV الحقيقية بالداخل' : 'Extract all real .WAV samples inside'}
                                  >
                                    <FileAudio className="w-3 h-3" />
                                    <span>{isAr ? 'استخراج عينات' : 'Extract Samples'}</span>
                                  </button>

                                  <button
                                    type="button"
                                    disabled={busyWavId === `export_${file.id}`}
                                    onClick={() => handleExportEntryWav(file)}
                                    className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 shadow-[inset_0_1px_0_rgba(52,211,153,0.25)] text-emerald-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                                    title={isAr ? 'تصدير ملف .WAV حقيقي جاهز للأورج' : 'Export real .WAV for keyboard'}
                                  >
                                    <Download className="w-3 h-3" />
                                    <span>{isAr ? 'تصدير .WAV' : 'Export .WAV'}</span>
                                  </button>
                                </>
                              )}

                              <button
                                type="button"
                                onClick={() => handleCopyPathsToTarget([file.relativePath])}
                                className="px-2.5 py-1.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 shadow-[inset_0_1px_0_rgba(56,189,248,0.2)] text-[#BAE6FD] font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                              >
                                <Copy className="w-3 h-3" />
                                <span>{isAr ? 'نسخ' : 'Copy'}</span>
                              </button>
                            </div>
                          </div>

                          {renderHeaderInspector(file)}
                        </div>
                      );
                    })
                  )}
                </div>
              </>
            ) : (
              <div className="py-12 px-4 text-center shadow-[inset_0_2px_12px_rgba(0,0,0,0.88)] rounded-xl bg-[#050507]/85 space-y-3">
                <FolderOpen className="w-8 h-8 text-[#38BDF8] mx-auto" />
                <div className="text-sm font-bold text-[#BAE6FD]">
                  {isAr ? 'اختر مجلد .SET أو ملف .ZIP للبدء' : 'Load a Real .SET Folder or .ZIP Archive'}
                </div>
                <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
                  {isAr
                    ? 'افتح مجلد سيت من الهاتف أو فلاشة USB OTG أو ملف .ZIP لفحص مجلدات STYLE و SOUND و PERFORM و PAD و MULTISMP و PCM.'
                    : 'Open a real .SET folder from device storage, USB OTG, or a .ZIP archive to inspect STYLE, SOUND, PERFORM, PAD, MULTISMP, and PCM files.'}
                </p>
              </div>
            )}
          </div>

          {/* Copy Selected Button */}
          {sourceSet && (
            <div className="pt-2.5 flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] text-slate-400 font-mono tabular-nums">
                {isAr
                  ? `المحدد: ${selectedSourcePaths.size} عنصر`
                  : `Selected: ${selectedSourcePaths.size} item(s)`}
              </span>
              <button
                type="button"
                disabled={selectedSourcePaths.size === 0}
                onClick={() => handleCopyPathsToTarget(Array.from(selectedSourcePaths))}
                className="hardware-keycap-gold active-press px-4 py-2 rounded-xl text-[#0B0D12] font-black text-xs inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {isAr
                    ? `نسخ المحدد إلى السيت الهدف (${selectedSourcePaths.size})`
                    : `Copy Selected to Target (${selectedSourcePaths.size})`}
                </span>
              </button>
            </div>
          )}
        </section>

        {/* RIGHT PANE: Target New .SET Builder */}
        <section className="retina-gold-card rounded-2xl p-4 flex flex-col justify-between space-y-3">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
              <div>
                <h3 className="text-sm font-black text-[#BAE6FD]">
                  {isAr ? '2. السيت الجديد قيد البناء (Target .SET)' : '2. Target .SET Builder'}
                </h3>
                <div className="text-[11px] text-slate-400 font-mono tabular-nums mt-0.5">
                  {normalizeSetName(targetSet.setName)} · {targetStats.totalFiles} {isAr ? 'ملف' : 'files'} ·{' '}
                  {formatFileSize(targetStats.totalBytes)}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={undoStack.length === 0}
                  onClick={handleUndo}
                  className="px-3 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] font-bold text-xs inline-flex items-center gap-1.5 disabled:opacity-35 whitespace-nowrap"
                >
                  <Undo2 className="w-3.5 h-3.5" />
                  <span>
                    {isAr ? `تراجع (${undoStack.length})` : `Undo (${undoStack.length})`}
                  </span>
                </button>
              </div>
            </div>

            {/* Explicit Pa4X Compression Warning for Pa3X / Pa600 / Pa900 */}
            {targetStats.pa4xCompressedWarnings.length > 0 && (
              <div className="p-3 rounded-xl bg-rose-950/60 ring-1 ring-rose-500/55 text-rose-100 text-xs space-y-1.5">
                <div className="font-black text-rose-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {isAr
                      ? `تحذير توافق Pa4X: ${targetStats.pa4xCompressedWarnings.length} ملف مضغوط لا يعمل على ${selectedModelSpec.name}.`
                      : `Pa4X Compression Warning: ${targetStats.pa4xCompressedWarnings.length} compressed file(s) unsupported on ${selectedModelSpec.name}.`}
                  </span>
                </div>
                <ul className="list-disc list-inside text-[11px] text-rose-200 font-mono space-y-0.5 max-h-24 overflow-y-auto">
                  {targetStats.pa4xCompressedWarnings.map((w) => (
                    <li key={w.relativePath}>
                      {w.relativePath} — {isAr ? w.reasonAr : w.reasonEn}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Target Subdirectory Tabs */}
            <div className="flex flex-wrap gap-1.5">
              {[...KORG_CANONICAL_FOLDERS, ...(targetStats.folderCounts.OTHER > 0 ? (['OTHER'] as const) : [])].map(
                (folder) => {
                  const count = targetStats.folderCounts[folder] || 0;
                  const active = targetFolderTab === folder;
                  return (
                    <button
                      key={folder}
                      type="button"
                      onClick={() => setTargetFolderTab(folder)}
                      className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                        active
                          ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_10px_rgba(56,189,248,0.4)]'
                          : 'bg-[#050507] text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] hover:bg-[#121218]'
                      }`}
                    >
                      {folder} ({count})
                    </button>
                  );
                }
              )}
            </div>

            {/* Search Filter in Target */}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
              <input
                type="text"
                value={targetSearch}
                onChange={(e) => setTargetSearch(e.target.value)}
                placeholder={
                  isAr
                    ? `بحث داخل ${targetFolderTab} في السيت الجديد...`
                    : `Filter ${targetFolderTab} in target .SET...`
                }
                className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
              />
            </div>

            {/* Real Target Files List */}
            <div
              className="max-h-[380px] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
              style={{ touchAction: 'pan-y' }}
            >
              {visibleTargetFiles.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500 bg-[#050507]/75 shadow-[inset_0_2px_10px_rgba(0,0,0,0.8)] rounded-xl">
                  {targetSet.files.length === 0
                    ? isAr
                      ? 'السيت الهدف فارغ حالياً. انسخ إيقاعات أو أصوات من السيت المصدر لبناء سيتك المدمج.'
                      : 'Target .SET is empty. Copy Styles, Sounds, Performances, or Pads from Source.'
                    : isAr
                    ? `لا توجد ملفات في مجلد ${FOLDER_LABELS[targetFolderTab].ar}.`
                    : `No files in ${targetFolderTab}.`}
                </div>
              ) : (
                visibleTargetFiles.map((file) => (
                  <div
                    key={file.id}
                    className="p-2.5 rounded-xl bg-[#050507]/90 hover:bg-[#0D0E14] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-[#BAE6FD] truncate" dir="ltr">
                          {file.fileName}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono tabular-nums">
                          {file.relativePath} · {formatFileSize(file.sizeBytes)}
                          {file.sourceSetName ? ` · ${file.sourceSetName}` : ''}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {(file.folder === 'PCM' ||
                          file.folder === 'MULTISMP' ||
                          file.ext === 'PCM' ||
                          file.ext === 'KMP' ||
                          file.ext === 'KSF') && (
                          <>
                            <button
                              type="button"
                              disabled={busyWavId === `entry_${file.id}`}
                              onClick={() => handlePreviewEntryWav(file)}
                              className={`px-2 py-1.5 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                                playingSampleId === `entry_${file.id}`
                                  ? 'bg-emerald-500/25 ring-1 ring-emerald-400/75 text-emerald-200'
                                  : 'bg-sky-500/15 hover:bg-sky-500/30 shadow-[inset_0_1px_0_rgba(56,189,248,0.25)] text-sky-200'
                              } disabled:opacity-50`}
                            >
                              {playingSampleId === `entry_${file.id}` ? (
                                <Square className="w-3 h-3 fill-current" />
                              ) : (
                                <Play className="w-3 h-3 fill-current" />
                              )}
                              <span>
                                {playingSampleId === `entry_${file.id}`
                                  ? isAr
                                    ? 'إيقاف'
                                    : 'Stop'
                                  : isAr
                                  ? 'استماع'
                                  : 'Listen'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={busyWavId === `export_${file.id}`}
                              onClick={() => handleExportEntryWav(file)}
                              className="px-2 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 shadow-[inset_0_1px_0_rgba(52,211,153,0.25)] text-emerald-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
                            >
                              <Download className="w-3 h-3" />
                              <span>.WAV</span>
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => handleDeleteTargetFile(file.relativePath)}
                          className="px-2.5 py-1.5 rounded-lg bg-rose-950/60 hover:bg-rose-900/70 shadow-[inset_0_1px_0_rgba(244,63,94,0.2)] text-rose-200 font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                          title={isAr ? 'حذف الملف' : 'Delete file'}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{isAr ? 'حذف' : 'Delete'}</span>
                        </button>
                      </div>
                    </div>

                    {renderHeaderInspector(file)}
                  </div>
                ))
              )}
            </div>
          </div>

          {/* 32-Byte Header Patch Preview Drawer Toggle */}
          {headerPatchReports.length > 0 && (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => setShowPatchPreview((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-bold text-[#BAE6FD] hover:text-[#38BDF8] py-1"
              >
                <span>
                  {isAr
                    ? `معاينة تعديل الترويسة (.STY / .PCG / .PRF) لموديل ${selectedModelSpec.name} (${headerPatchReports.length} ملف)`
                    : `32-Byte Header Patch Preview for ${selectedModelSpec.name} (${headerPatchReports.length} files)`}
                </span>
                {showPatchPreview ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showPatchPreview && (
                <div className="mt-2 max-h-40 overflow-y-auto space-y-2 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.88)] rounded-xl p-2.5 text-[10px] font-mono">
                  {headerPatchReports.map((rep) => (
                    <div key={rep.relativePath} className="pb-1.5">
                      <div className="flex items-center justify-between gap-2 text-[#BAE6FD]">
                        <span>{rep.relativePath}</span>
                        <span className={rep.wasPatched ? 'text-emerald-400' : 'text-slate-400'}>
                          {rep.wasPatched ? 'PATCHED' : 'PRESERVED'}
                        </span>
                      </div>
                      <div className="text-slate-400">{rep.note}</div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Export & Direct USB / KORG DISK Write Section */}
      <section className="oled-metal-panel rounded-2xl p-4 sm:p-5 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-1">
            <h3 className="text-sm font-black text-[#BAE6FD] flex items-center gap-2">
              <Usb className="w-4 h-4 text-[#38BDF8] shrink-0" />
              <span>
                {isAr
                  ? '3. التصدير والحفظ إلى USB OTG أو قرص الأورج (DISK)'
                  : '3. Export & Direct Write to USB OTG / Keyboard Storage'}
              </span>
            </h3>
            <p className="text-[11px] text-slate-400">
              {isAr
                ? 'تصدير السيت كملف .SET.ZIP أو حفظ المجلد مباشرة.'
                : 'Export as compressed .SET.ZIP or save the .SET folder directly.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {canWriteDirectFolder && (
              <button
                type="button"
                disabled={isExporting || targetSet.files.length === 0}
                onClick={handleWriteDirectToDisk}
                className="hardware-keycap-gold active-press px-4 py-2.5 rounded-xl text-[#0B0D12] font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
              >
                <Usb className="w-4 h-4 shrink-0" />
                <span>
                  {isAr ? 'كتابة مجلد .SET مباشرة على القرص' : 'Write .SET Folder Directly'}
                </span>
              </button>
            )}

            <button
              type="button"
              disabled={isExporting || targetSet.files.length === 0}
              onClick={handleExportZip}
              className="hardware-keycap-gold active-press px-4 py-2.5 rounded-xl text-[#0B0D12] font-black text-xs inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <Download className="w-4 h-4 shrink-0" />
              <span>
                {isExporting
                  ? isAr
                    ? 'جاري التصدير...'
                    : 'Exporting...'
                  : isAr
                  ? 'تصدير .SET.ZIP'
                  : 'Export .SET.ZIP'}
              </span>
            </button>
          </div>
        </div>

        {/* Live Write Progress */}
        {exportProgress && (
          <div className="space-y-1 pt-2">
            <div className="flex items-center justify-between text-[11px] font-mono tabular-nums text-[#BAE6FD]">
              <span className="truncate">{exportProgress.file}</span>
              <span>
                {exportProgress.current} / {exportProgress.total}
              </span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#050507] overflow-hidden">
              <div
                className="h-full bg-[#38BDF8] transition-all duration-150"
                style={{
                  width: `${
                    exportProgress.total > 0
                      ? Math.round((exportProgress.current / exportProgress.total) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
          </div>
        )}
      </section>
        </>
      )}

      {paWorkspaceTab === 'extractor' && (
        <section
          onDragOver={(e) => {
            e.preventDefault();
            e.stopPropagation();
          }}
          onDrop={(e) => {
            if (extractorSubMode === 'voices') handleExtractorDrop(e);
            else {
              e.preventDefault();
              e.stopPropagation();
              const f = e.dataTransfer?.files;
              if (f && f.length > 0) handleCutterFileSelected(f);
            }
          }}
          className="oled-metal-panel rounded-2xl p-4 sm:p-6 space-y-5 shadow-2xl"
        >
          {/* Sub-Mode Switcher: Voices Extractor WAV vs External Audio / Loop Cutter */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 flex-1">
              <button
                type="button"
                onClick={() => {
                  stopWavPreview();
                  setExtractorSubMode('voices');
                }}
                className={`px-4 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition-all active-press ${
                  extractorSubMode === 'voices'
                    ? 'hardware-keycap-gold text-[#0B0D12] shadow-lg'
                    : 'bg-[#050507] hover:bg-[#141418] text-[#BAE6FD] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)]'
                }`}
              >
                <FileAudio className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? 'مستخرج الأصوات والآلات WAV'
                    : 'Voices & Instruments WAV Extractor'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  stopWavPreview();
                  setExtractorSubMode('cutter');
                }}
                className={`px-4 py-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition-all active-press ${
                  extractorSubMode === 'cutter'
                    ? 'hardware-keycap-gold text-[#0B0D12] shadow-lg'
                    : 'bg-[#050507] hover:bg-[#141418] text-[#BAE6FD] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)]'
                }`}
              >
                <Scissors className="w-4 h-4 shrink-0" />
                <span>
                  {isAr
                    ? 'قصّ إيقاع أو صوت خارجي (MP3 / WAV / MP4)'
                    : 'Cut External Audio / Loop to WAV'}
                </span>
              </button>
            </div>
          </div>

          {extractorSubMode === 'voices' ? (
            <div className="space-y-5">
              {/* Header & Primary Import Action Buttons */}
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-3">
                <div>
                  <h2 className="text-xl sm:text-2xl font-black text-[#BAE6FD] tracking-tight flex items-center gap-3">
                    <Music2 className="w-6 h-6 text-[#38BDF8] shrink-0" />
                    <span>
                      {isAr
                        ? 'مستخرج الأصوات والآلات الحقيقية'
                        : 'Real Instrument Voices Extractor'}
                    </span>
                  </h2>
                  <p className="text-sm text-slate-300 mt-1.5 leading-relaxed">
                    {isAr
                      ? 'استمع للعينات بوضوح واختر للتصدير بصيغة WAV أو حزمة (.KMP + .KSF).'
                      : 'Audition samples clearly and export WAV or (.KMP + .KSF) packages.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                  <button
                    type="button"
                    disabled={isBatchExtracting}
                    onClick={() => extractorFilesInputRef.current?.click()}
                    className="hardware-keycap-gold active-press min-h-[48px] px-4 py-3 rounded-xl text-[#0B0D12] font-black text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>
                      {isBatchExtracting
                        ? isAr
                          ? 'جاري الاستخراج...'
                          : 'Extracting...'
                        : isAr
                        ? 'استيراد أصوات السيتات'
                        : 'Import Voice / SET Files'}
                    </span>
                  </button>

                  <button
                    type="button"
                    disabled={isBatchExtracting}
                    onClick={() => extractorZipInputRef.current?.click()}
                    className="hardware-keycap-dark active-press min-h-[48px] px-4 py-3 rounded-xl text-[#BAE6FD] font-bold text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                  >
                    <FileArchive className="w-4 h-4 shrink-0 text-[#38BDF8]" />
                    <span>{isAr ? 'فتح سيت .ZIP / .PPF' : 'Open .ZIP / .PPF'}</span>
                  </button>

                  {sourceSet && (
                    <button
                      type="button"
                      disabled={isBatchExtracting}
                      onClick={handleExtractFromOpenedSourceSet}
                      className="min-h-[48px] px-4 py-3 rounded-xl bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 shadow-[inset_0_1px_0_rgba(56,189,248,0.22)] text-[#BAE6FD] font-black text-sm inline-flex items-center gap-2 whitespace-nowrap disabled:opacity-50"
                    >
                      <FolderOpen className="w-4 h-4 shrink-0 text-[#BAE6FD]" />
                      <span>
                        {isAr
                          ? `من السيت المفتوح (${sourceSet.setName})`
                          : `From Loaded Set (${sourceSet.setName})`}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              {/* Warning / Error Banner */}
              {unifiedOutcome && (unifiedOutcome.errorAr || unifiedOutcome.skippedEncryptedFiles.length > 0) && (
                <div className="px-4 py-3.5 rounded-xl bg-[#38BDF8]/10 ring-1 ring-[#38BDF8]/35 text-[#BAE6FD] text-sm flex items-start gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-[#38BDF8] shrink-0 mt-1" />
                  <div className="space-y-1">
                    {unifiedOutcome.errorAr && (
                      <div className="font-bold">
                        {isAr ? unifiedOutcome.errorAr : unifiedOutcome.errorEn}
                      </div>
                    )}
                    {unifiedOutcome.skippedEncryptedFiles.length > 0 && (
                      <div className="text-xs text-[#BAE6FD]/90">
                        {isAr
                          ? `ملفات محمية بتشفير تجاري تم تجاوزها: ${unifiedOutcome.skippedEncryptedFiles.slice(0, 6).join('، ')}`
                          : `Skipped encrypted/protected files: ${unifiedOutcome.skippedEncryptedFiles.slice(0, 6).join(', ')}`}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* Empty / Drop State vs Real Extracted Voices */}
              {!unifiedOutcome ? (
                <div className="py-14 px-4 rounded-2xl shadow-[inset_0_2px_14px_rgba(0,0,0,0.88)] bg-[#050507] text-center space-y-5">
                  <div className="w-16 h-16 mx-auto rounded-2xl bg-[#38BDF8]/15 shadow-[inset_0_1px_0_rgba(56,189,248,0.25)] flex items-center justify-center">
                    <Volume2 className="w-8 h-8 text-[#BAE6FD]" />
                  </div>
                  <div className="space-y-2">
                    <div className="text-base sm:text-lg font-black text-[#BAE6FD]">
                      {isAr
                        ? 'اختر ملفات الأصوات والآلات أو أسقطها هنا'
                        : 'Select Voice & Instrument files or drop them here'}
                    </div>
                    <div className="text-sm text-slate-400 leading-relaxed">
                      {isAr
                        ? 'ملفات (.ksc · .ksf · .kmp · .pcm · .pcg · .ppf · .uvn · .tvn · .zip)'
                        : 'Files (.ksc, .ksf, .kmp, .pcm, .pcg, .ppf, .uvn, .tvn, .zip)'}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                    <button
                      type="button"
                      onClick={() => extractorFilesInputRef.current?.click()}
                      className="hardware-keycap-gold active-press min-h-[50px] px-6 py-3 rounded-xl text-[#0B0D12] font-black text-sm sm:text-base inline-flex items-center gap-2.5"
                    >
                      <Upload className="w-5 h-5" />
                      <span>{isAr ? 'اختر ملفات الأصوات والآلات' : 'Choose Voice / SET Files'}</span>
                    </button>
                    {sourceSet && (
                      <button
                        type="button"
                        onClick={handleExtractFromOpenedSourceSet}
                        className="hardware-keycap-dark active-press min-h-[50px] px-6 py-3 rounded-xl text-[#BAE6FD] font-bold text-sm sm:text-base inline-flex items-center gap-2.5"
                      >
                        <FolderOpen className="w-5 h-5 text-[#38BDF8]" />
                        <span>{isAr ? 'استخراج من السيت المفتوح' : 'Use Opened Set'}</span>
                      </button>
                    )}
                  </div>
                </div>
              ) : unifiedOutcome.items.length === 0 ? (
                <div className="py-12 px-4 rounded-2xl shadow-[inset_0_2px_12px_rgba(0,0,0,0.85)] bg-[#050507] text-center text-sm text-slate-300">
                  {isAr
                    ? 'لم يتم العثور على عينات أصوات غير مشفرة في الملفات المختارة.'
                    : 'No unencrypted voice samples found in the selected files.'}
                </div>
              ) : (
                <div className="space-y-4 pb-24">
                  {/* Top Search & Smart Selection Control Deck */}
                  <div className="rounded-2xl bg-[#050507] shadow-[inset_0_2px_12px_rgba(0,0,0,0.88)] p-3.5 sm:p-4 space-y-3.5">
                    {/* Row 1: Instant Top Search Bar */}
                    <div className="relative w-full">
                      <Search className="w-5 h-5 text-[#38BDF8]/80 absolute top-1/2 -translate-y-1/2 start-3.5 pointer-events-none" />
                      <input
                        type="text"
                        value={batchSearch}
                        onChange={(e) => setBatchSearch(e.target.value)}
                        placeholder={
                          isAr
                            ? 'بحث فوري باسم الصوت أو الآلة أو الدرجة (مثال: Violin, Oud, C4)...'
                            : 'Instant search by voice, instrument, or root note (Violin, C4)...'
                        }
                        className="w-full min-h-[50px] ps-11 pe-12 py-3 rounded-xl bg-[#0B0B0E] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-sm sm:text-base font-medium text-[#F8FAFC] placeholder:text-slate-400 focus:outline-none focus:ring-1 focus:ring-[#38BDF8] transition-colors"
                      />
                      {batchSearch.trim().length > 0 && (
                        <button
                          type="button"
                          onClick={() => setBatchSearch('')}
                          aria-label={isAr ? 'مسح البحث' : 'Clear search'}
                          className="absolute top-1/2 -translate-y-1/2 end-1.5 min-w-[44px] min-h-[44px] rounded-lg flex items-center justify-center text-slate-400 hover:text-[#BAE6FD] hover:bg-[#38BDF8]/10 transition-colors"
                        >
                          <X className="w-5 h-5" />
                        </button>
                      )}
                    </div>

                    {/* Row 2: Quick Selection Controls (Select All / Deselect All + Smart 3-Sample Selector) */}
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                      <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-2.5 w-full sm:w-auto">
                        <button
                          type="button"
                          disabled={filteredUnifiedItems.length === 0 || isBatchSavingSamples || isExportingKmpPackage}
                          onClick={handleToggleSelectAllFiltered}
                          className={`min-h-[46px] px-4 py-2.5 rounded-xl font-black text-sm inline-flex items-center justify-center gap-2 transition-all active-press disabled:opacity-40 ${
                            allFilteredSelected
                              ? 'bg-[#38BDF8]/20 ring-1 ring-[#38BDF8]/75 text-[#BAE6FD]'
                              : 'bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD]'
                          }`}
                        >
                          <Check className="w-4 h-4 shrink-0 text-[#BAE6FD]" />
                          <span>
                            {allFilteredSelected
                              ? isAr
                                ? 'إلغاء تحديد الظاهر'
                                : 'Deselect Visible'
                              : isAr
                              ? `تحديد الكل (${filteredUnifiedItems.length})`
                              : `Select All (${filteredUnifiedItems.length})`}
                          </span>
                        </button>

                        {selectedSampleIds.size > 0 && (
                          <button
                            type="button"
                            disabled={isBatchSavingSamples || isExportingKmpPackage}
                            onClick={handleDeselectAllSamples}
                            className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-slate-200 font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-40 active-press"
                          >
                            <X className="w-4 h-4 shrink-0 text-slate-400" />
                            <span>{isAr ? 'إلغاء التحديد بالكامل' : 'Clear Selection'}</span>
                          </button>
                        )}

                        <button
                          type="button"
                          disabled={filteredUnifiedItems.length === 0 || isBatchSavingSamples || isExportingKmpPackage}
                          onClick={handleSmartSelectThreeSamples}
                          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#38BDF8]/20 to-[#BAE6FD]/10 hover:from-[#38BDF8]/30 hover:to-[#BAE6FD]/20 shadow-[inset_0_1px_0_rgba(56,189,248,0.28),0_6px_16px_rgba(0,0,0,0.6)] text-[#BAE6FD] font-black text-sm inline-flex items-center justify-center gap-2 disabled:opacity-40 active-press"
                        >
                          <Sparkles className="w-4 h-4 shrink-0 text-[#BAE6FD]" />
                          <span>
                            {isAr
                              ? 'اختيار ذكي (3 عينات: قرار + وسط + جواب)'
                              : 'Smart Select (3 Samples: Low + Mid + High)'}
                          </span>
                        </button>
                      </div>

                      <div className="text-xs sm:text-sm font-bold text-slate-300 tabular-nums shrink-0">
                        {isAr
                          ? `المعروض: ${filteredUnifiedItems.length} من ${unifiedDurationStats.total}`
                          : `Showing ${filteredUnifiedItems.length} of ${unifiedDurationStats.total}`}
                      </div>
                    </div>

                    {/* Row 3: Category Filter Tabs + Long-Sample Filter */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {(
                          [
                            {
                              id: 'all',
                              labelAr: 'الكل',
                              labelEn: 'All',
                              count: unifiedCategoryCounts.all,
                            },
                            {
                              id: 'instrument',
                              labelAr: 'آلات موسيقية',
                              labelEn: 'Instruments',
                              count: unifiedCategoryCounts.instrument,
                            },
                            {
                              id: 'drum',
                              labelAr: 'إيقاعات وطبلة',
                              labelEn: 'Drums & Kits',
                              count: unifiedCategoryCounts.drum,
                            },
                          ] as const
                        ).map((tab) => {
                          const active = voiceCategoryFilter === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              onClick={() => setVoiceCategoryFilter(tab.id)}
                              className={`min-h-[44px] px-4 py-2 rounded-xl text-sm font-black transition-all active-press inline-flex items-center gap-2 ${
                                active
                                  ? 'hardware-keycap-gold text-[#0B0D12] shadow-md'
                                  : 'bg-[#0B0B0E] hover:bg-[#141418] text-[#BAE6FD] shadow-[inset_0_1px_0_rgba(56,189,248,0.14)]'
                              }`}
                            >
                              <span>{isAr ? tab.labelAr : tab.labelEn}</span>
                              <span
                                className={`text-xs font-mono tabular-nums ${
                                  active ? 'text-[#0B0D12]/80' : 'text-[#BAE6FD]/90'
                                }`}
                              >
                                ({tab.count})
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        onClick={() => setOnlyLongVoicesFilter((prev) => !prev)}
                        className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-black transition-all active-press inline-flex items-center gap-2 ${
                          onlyLongVoicesFilter
                            ? 'bg-emerald-500/15 ring-1 ring-emerald-400/70 text-emerald-200'
                            : 'bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] text-slate-300'
                        }`}
                      >
                        <Check className={`w-4 h-4 shrink-0 ${onlyLongVoicesFilter ? 'text-emerald-300' : 'text-slate-500'}`} />
                        <span>
                          {isAr
                            ? `العينات الطويلة فقط ≥ 0.45s (${unifiedDurationStats.longCount})`
                            : `Long Samples ≥ 0.45s (${unifiedDurationStats.longCount})`}
                        </span>
                      </button>
                    </div>
                  </div>

                  {/* Champagne Gold & Dark Slate Voice Cards */}
                  {filteredUnifiedItems.length === 0 ? (
                    <div className="py-10 px-4 text-center text-sm text-slate-300 shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-2xl bg-[#050507] space-y-3">
                      <div>
                        {onlyLongVoicesFilter && unifiedDurationStats.longCount === 0 && unifiedDurationStats.shortCount > 0
                          ? isAr
                            ? `جميع العينات المستخرجة (${unifiedDurationStats.shortCount}) قصيرة أقل من 0.45 ثانية.`
                            : `All ${unifiedDurationStats.shortCount} extracted sample(s) are shorter than 0.45s.`
                          : isAr
                          ? 'لا توجد أصوات تطابق البحث أو الفلتر الحالي.'
                          : 'No voices match your current filter or search.'}
                      </div>
                      {onlyLongVoicesFilter && unifiedDurationStats.shortCount > 0 && (
                        <button
                          type="button"
                          onClick={() => setOnlyLongVoicesFilter(false)}
                          className="min-h-[44px] px-4 py-2 rounded-xl bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 shadow-[inset_0_1px_0_rgba(56,189,248,0.22)] text-[#BAE6FD] font-bold text-sm"
                        >
                          {isAr
                            ? `إظهار العينات القصيرة (< 0.45s) (${unifiedDurationStats.shortCount})`
                            : `Show Short Samples (< 0.45s) (${unifiedDurationStats.shortCount})`}
                        </button>
                      )}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 stage-smooth-surface">
                      {filteredUnifiedItems.map((item) => {
                        const isPlayingThis = playingSampleId === item.id;
                        const isBusyExport = busyWavId === `sample_export_${item.id}`;
                        const isSelected = selectedSampleIds.has(item.id);
                        const isDrum = item.sampleCategory === 'drum';

                        return (
                          <div
                            key={item.id}
                            className={`rounded-2xl p-4 sm:p-4.5 transition-all flex flex-col justify-between gap-3.5 ${
                              isPlayingThis
                                ? 'bg-[#09090D] ring-1 ring-emerald-400/75 shadow-[0_8px_24px_rgba(16,185,129,0.16)]'
                                : isSelected
                                ? 'bg-[#09090D] ring-1 ring-[#38BDF8]/75 shadow-[0_8px_24px_rgba(56,189,248,0.16)]'
                                : 'bg-[#09090D] hover:bg-[#0D0F16] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_8px_22px_rgba(0,0,0,0.75)]'
                            }`}
                          >
                            {/* Top Row: Large Touch Checkbox + Title + Root Note */}
                            <div className="flex items-start gap-3">
                              <button
                                type="button"
                                role="checkbox"
                                aria-checked={isSelected}
                                aria-label={item.displayTitle}
                                onClick={() => toggleSampleSelection(item.id)}
                                className="min-w-[46px] min-h-[46px] -m-1 flex items-center justify-center rounded-xl hover:bg-[#38BDF8]/10 active:scale-95 transition-all shrink-0"
                              >
                                <span
                                  className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors ${
                                    isSelected
                                      ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_10px_rgba(56,189,248,0.45)]'
                                      : 'bg-[#050507] ring-1 ring-[#38BDF8]/35 text-transparent hover:ring-[#BAE6FD]'
                                  }`}
                                >
                                  <Check className="w-4.5 h-4.5 stroke-[3]" />
                                </span>
                              </button>

                              <button
                                type="button"
                                onClick={() => toggleSampleSelection(item.id)}
                                className="min-w-0 flex-1 text-start space-y-1.5"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <div
                                    className="text-base sm:text-lg font-black text-[#F8FAFC] leading-snug truncate"
                                    dir="ltr"
                                    title={item.displayTitle}
                                  >
                                    {item.displayTitle}
                                  </div>

                                  {item.rootKeyLabel && (
                                    <span
                                      className="shrink-0 text-sm font-black text-[#BAE6FD] font-mono tabular-nums whitespace-nowrap"
                                      dir="ltr"
                                    >
                                      {item.rootKeyLabel}
                                    </span>
                                  )}
                                </div>

                                <div className="text-xs sm:text-sm text-slate-300 font-medium tabular-nums flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <span className={isDrum ? 'text-rose-300 font-bold' : 'text-[#BAE6FD]/90 font-bold'}>
                                    {isDrum
                                      ? isAr
                                        ? 'إيقاع / طبلة'
                                        : 'Drum / Kit'
                                      : isAr
                                      ? 'آلة موسيقية'
                                      : 'Instrument'}
                                  </span>
                                  <span className="text-slate-600">·</span>
                                  <span dir="ltr" className="font-mono text-slate-300">
                                    {item.durationSeconds.toFixed(2)}s · {item.sizeKb.toFixed(0)} KB · 44.1 kHz
                                  </span>
                                </div>
                              </button>
                            </div>

                            {/* Bottom Row: Touch-Friendly Audio Preview & Individual Share */}
                            <div className="grid grid-cols-3 gap-2.5 pt-1">
                              <button
                                type="button"
                                onClick={() => handlePlayUnifiedItem(item)}
                                className={`col-span-2 min-h-[48px] px-4 py-2.5 rounded-xl font-black text-sm sm:text-base inline-flex items-center justify-center gap-2.5 transition-all active-press ${
                                  isPlayingThis
                                    ? 'bg-emerald-500/25 ring-1 ring-emerald-400/75 text-emerald-100 shadow-md'
                                    : 'bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD]'
                                }`}
                              >
                                {isPlayingThis ? (
                                  <Square className="w-4 h-4 fill-current shrink-0" />
                                ) : (
                                  <Play className="w-4 h-4 fill-current shrink-0 text-[#38BDF8]" />
                                )}
                                <span>
                                  {isPlayingThis
                                    ? isAr
                                      ? 'إيقاف الصوت'
                                      : 'Stop'
                                    : isAr
                                    ? 'استماع'
                                    : 'Listen'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusyExport}
                                onClick={() => handleExportUnifiedItem(item)}
                                title={isAr ? 'مشاركة فردية عبر تطبيق خارجي' : 'Share WAV externally'}
                                className="col-span-1 min-h-[48px] px-3 py-2.5 rounded-xl bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.14)] text-[#BAE6FD] font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 disabled:opacity-50 active-press"
                              >
                                <Share2 className="w-4 h-4 shrink-0 text-[#38BDF8]" />
                                <span>{isAr ? 'مشاركة' : 'Share'}</span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Floating Sticky Bottom Action Bar (appears immediately when >= 1 sample selected) */}
                  {(selectedUnifiedItems.length > 0 || batchSaveProgress || batchSavedNotice) && (
                    <div className="sticky bottom-0 z-50 pt-2">
                      <div className="rounded-2xl bg-[#09090D]/95 backdrop-blur-xl ring-1 ring-[#38BDF8]/35 p-3.5 sm:p-4 space-y-3 shadow-[0_-12px_36px_rgba(0,0,0,0.9)]">
                        {/* Gold Selected Counter */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                          <div className="text-base sm:text-lg font-black text-[#BAE6FD] tabular-nums flex items-center gap-2">
                            <CheckCircle2 className="w-5 h-5 text-[#38BDF8] shrink-0" />
                            <span>
                              {isAr
                                ? `المحدد: ${selectedUnifiedItems.length} عينة`
                                : `Selected: ${selectedUnifiedItems.length} sample(s)`}
                            </span>
                          </div>

                          {selectedUnifiedItems.length > 0 && (
                            <button
                              type="button"
                              disabled={isBatchSavingSamples || isExportingKmpPackage}
                              onClick={handleDeselectAllSamples}
                              className="min-h-[36px] px-3 py-1 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-xs font-bold text-slate-300 inline-flex items-center gap-1.5 disabled:opacity-40"
                            >
                              <X className="w-3.5 h-3.5" />
                              <span>{isAr ? 'إلغاء التحديد' : 'Clear'}</span>
                            </button>
                          )}
                        </div>

                        {/* Two Prominent Export Buttons: Save All (WAV) + Export All (.KMP + .KSF) */}
                        {selectedUnifiedItems.length > 0 && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <button
                              type="button"
                              disabled={isBatchSavingSamples || isExportingKmpPackage}
                              onClick={handleBatchSaveSelectedSamples}
                              className="hardware-keycap-gold active-press min-h-[52px] px-4 py-3 rounded-xl text-[#0B0D12] font-black text-sm sm:text-base inline-flex items-center justify-center gap-2 disabled:opacity-45 shadow-lg"
                            >
                              <Download className="w-5 h-5 shrink-0" />
                              <span>
                                {isBatchSavingSamples
                                  ? isAr
                                    ? `حفظ (${batchSaveProgress?.current || 0}/${batchSaveProgress?.total || selectedUnifiedItems.length})...`
                                    : `Saving (${batchSaveProgress?.current || 0}/${batchSaveProgress?.total || selectedUnifiedItems.length})...`
                                  : isAr
                                  ? 'حفظ الكل (WAV)'
                                  : 'Save All (WAV)'}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isBatchSavingSamples || isExportingKmpPackage}
                              onClick={handleExportKmpPackage}
                              className="min-h-[52px] px-4 py-3 rounded-xl bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 shadow-[inset_0_1px_0_rgba(56,189,248,0.28)] text-[#BAE6FD] font-black text-sm sm:text-base inline-flex items-center justify-center gap-2 disabled:opacity-45 active-press"
                            >
                              <FileArchive className="w-5 h-5 shrink-0 text-[#38BDF8]" />
                              <span>
                                {isExportingKmpPackage
                                  ? isAr
                                    ? 'جاري التصدير...'
                                    : 'Exporting...'
                                  : isAr
                                  ? 'تصدير الكل (.KMP + .KSF)'
                                  : 'Export All (.KMP + .KSF)'}
                              </span>
                            </button>
                          </div>
                        )}

                        {/* Batch Write Progress Bar */}
                        {batchSaveProgress && (
                          <div className="space-y-1.5 pt-1.5">
                            <div className="flex items-center justify-between gap-2 text-xs font-mono tabular-nums text-[#BAE6FD]">
                              <span className="truncate" dir="ltr">
                                {batchSaveProgress.fileName}
                              </span>
                              <span className="shrink-0">
                                {batchSaveProgress.current} / {batchSaveProgress.total}
                              </span>
                            </div>
                            <div className="h-2.5 w-full rounded-full bg-[#050507] shadow-[inset_0_1px_4px_rgba(0,0,0,0.9)] overflow-hidden">
                              <div
                                className="h-full bg-gradient-to-r from-[#38BDF8] to-emerald-400 transition-all duration-150"
                                style={{
                                  width: `${
                                    batchSaveProgress.total > 0
                                      ? Math.round((batchSaveProgress.current / batchSaveProgress.total) * 100)
                                      : 0
                                  }%`,
                                }}
                              />
                            </div>
                          </div>
                        )}

                        {/* Direct Save Path Confirmation / Error Banner */}
                        {batchSavedNotice && (
                          <div
                            className={`px-3.5 py-2.5 rounded-xl text-xs sm:text-sm flex items-start justify-between gap-2 ${
                              batchSavedNotice.type === 'err'
                                ? 'bg-rose-950/60 ring-1 ring-rose-500/50 text-rose-200'
                                : 'bg-emerald-950/55 ring-1 ring-emerald-400/55 text-emerald-200'
                            }`}
                          >
                            <div className="flex items-start gap-2.5 min-w-0">
                              {batchSavedNotice.type === 'err' ? (
                                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-rose-400" />
                              ) : (
                                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                              )}
                              <div className="space-y-0.5 min-w-0">
                                {batchSavedNotice.type === 'err' ? (
                                  <div className="font-bold">{batchSavedNotice.message}</div>
                                ) : batchSavedNotice.isKmpPackage ? (
                                  <>
                                    <div className="font-black">
                                      {isAr
                                        ? `تم إنشاء حزمة ${batchSavedNotice.kmpName} (${batchSavedNotice.count} منطقة KSF) جاهزة للاستيراد في الأورج`
                                        : `Built ${batchSavedNotice.kmpName} (${batchSavedNotice.count} KSF zones) ready for keyboard Import`}
                                    </div>
                                    <div className="text-xs font-mono text-emerald-300 break-all" dir="ltr">
                                      {batchSavedNotice.path}
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="font-black">
                                      {batchSavedNotice.isNative
                                        ? isAr
                                          ? `تم حفظ ${batchSavedNotice.count} عينة WAV بنجاح داخل الهاتف`
                                          : `Saved ${batchSavedNotice.count} WAV sample(s) directly inside device storage`
                                        : isAr
                                        ? `تم تنزيل ${batchSavedNotice.count} عينة WAV بنجاح`
                                        : `Downloaded ${batchSavedNotice.count} WAV sample(s) successfully`}
                                    </div>
                                    <div className="text-xs font-mono text-emerald-300 break-all" dir="ltr">
                                      {batchSavedNotice.path}
                                    </div>
                                  </>
                                )}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => setBatchSavedNotice(null)}
                              className="min-w-[36px] min-h-[36px] flex items-center justify-center text-slate-400 hover:text-white shrink-0"
                              aria-label="Close"
                            >
                              <X className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            /* External Audio / Loop Cutter -> Korg 44.1kHz 16-bit Mono WAV */
            <div className="space-y-5">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg sm:text-xl font-black text-[#BAE6FD] flex items-center gap-2.5">
                    <Scissors className="w-5 h-5 text-[#38BDF8] shrink-0" />
                    <span>
                      {isAr
                        ? 'مقصّ الدورة والصوت الخارجي — Loop & Voice Cutter (.WAV)'
                        : 'External Audio & Loop Cutter → 44.1kHz 16-bit WAV'}
                    </span>
                  </h2>
                  <p className="text-xs text-slate-400 mt-1">
                    {isAr
                      ? 'قصّ الصوت بدقة مع معاينة التكرار المتصل وتصدير WAV متوافق مع الأورج.'
                      : 'Trim audio with millisecond precision, preview seamless loops, and export 44100 Hz 16-bit Mono WAV.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={isCutterDecoding}
                    onClick={openCutterFilePicker}
                    className="hardware-keycap-gold active-press px-4 py-3 rounded-xl text-[#0B0D12] font-black text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4 shrink-0" />
                    <span>
                      {isCutterDecoding
                        ? isAr
                          ? 'جاري قراءة الصوت...'
                          : 'Decoding Audio...'
                        : isAr
                        ? 'اختر ملف صوت أو فيديو (MP3 / WAV / MP4)'
                        : 'Choose Audio / Video (MP3 / WAV / MP4)'}
                    </span>
                  </button>
                  {isCutterDecoding && (
                    <button
                      type="button"
                      onClick={cancelCutterDecode}
                      className="px-3.5 py-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 ring-1 ring-rose-400/50 text-rose-200 font-black text-xs inline-flex items-center gap-1.5"
                    >
                      <X className="w-4 h-4" />
                      <span>{isAr ? 'إلغاء' : 'Cancel'}</span>
                    </button>
                  )}
                </div>
              </div>

              {cutterError && (
                <div className="px-4 py-3 rounded-xl bg-rose-500/15 ring-1 ring-rose-500/40 text-rose-200 text-xs flex items-center gap-2.5">
                  <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{cutterError}</span>
                </div>
              )}

              {!cutterAudio ? (
                <div className="py-12 px-4 rounded-2xl shadow-[inset_0_2px_16px_rgba(0,0,0,0.88)] bg-[#050507] text-center space-y-4">
                  <div className="w-14 h-14 mx-auto rounded-2xl bg-[#38BDF8]/15 shadow-[inset_0_1px_0_rgba(56,189,248,0.28)] flex items-center justify-center">
                    <Scissors className="w-7 h-7 text-[#38BDF8]" />
                  </div>
                  <div className="space-y-1.5">
                    <div className="text-sm sm:text-base font-black text-[#BAE6FD]">
                      {isAr
                        ? 'اختر ملف صوت أو فيديو لقصّه بدقة'
                        : 'Select an audio or video file to trim precisely'}
                    </div>
                    <div className="text-xs text-slate-400">
                      {isAr
                        ? 'حدد البداية والنهاية ثم صدّر المقطع بصيغة 44100 Hz 16-bit Mono WAV.'
                        : 'Set Start/End points and export as 44100 Hz 16-bit Mono WAV.'}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isCutterDecoding}
                    onClick={openCutterFilePicker}
                    className="hardware-keycap-gold active-press px-5 py-3 rounded-xl text-[#0B0D12] font-black text-sm inline-flex items-center gap-2 disabled:opacity-50"
                  >
                    <Upload className="w-4 h-4" />
                    <span>{isAr ? 'فتح ملف صوتي / فيديو الآن' : 'Open Audio / Video File'}</span>
                  </button>
                </div>
              ) : (
                <div className="space-y-4 rounded-2xl bg-[#050507] shadow-[inset_0_2px_16px_rgba(0,0,0,0.88)] p-4 sm:p-5">
                  <video
                    ref={cutterMediaRef}
                    src={cutterAudio.objectUrl}
                    playsInline
                    preload="auto"
                    className="hidden"
                  />
                  {/* Loaded File Meta + Cut Name */}
                  <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3">
                    <div className="min-w-0">
                      <div className="text-sm font-black text-[#BAE6FD] truncate" dir="ltr">
                        {cutterAudio.fileName}
                      </div>
                      <div className="text-xs text-slate-400 font-mono tabular-nums mt-0.5" dir="ltr">
                        {formatTimeMs(cutterAudio.durationMs)} · {cutterAudio.sampleRate} Hz ·{' '}
                        {cutterAudio.channels === 2 ? 'Stereo → Mono' : 'Mono'}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[11px] font-bold text-slate-400 whitespace-nowrap">
                        {isAr ? 'اسم ملف WAV:' : 'Output Name:'}
                      </span>
                      <input
                        type="text"
                        value={cutterOutputName}
                        onChange={(e) => setCutterOutputName(e.target.value)}
                        dir="ltr"
                        className="w-48 px-3 py-1.5 rounded-lg bg-[#0B0B0E] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] text-xs font-bold text-[#BAE6FD] focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                      />
                    </div>
                  </div>

                  {/* Interactive Waveform Canvas */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>
                        {isAr
                          ? 'اضغط أو اسحب على الموجة لتحديد البداية (S) والنهاية (E)'
                          : 'Click or drag on waveform to place Start (S) and End (E)'}
                      </span>
                      <span className="font-mono tabular-nums text-[#BAE6FD] font-bold" dir="ltr">
                        {isAr ? 'طول المقطع:' : 'Selection:'}{' '}
                        {((cutterEndMs - cutterStartMs) / 1000).toFixed(3)} s (~
                        {Math.max(
                          1,
                          Math.round((((cutterEndMs - cutterStartMs) / 1000) * 44100 * 2 + 44) / 1024)
                        )}{' '}
                        KB)
                      </span>
                    </div>

                    <canvas
                      ref={cutterCanvasRef}
                      width={900}
                      height={150}
                      onPointerDown={(e) => {
                        e.currentTarget.setPointerCapture(e.pointerId);
                        updateMarkerFromCanvasPointer(e.clientX);
                      }}
                      onPointerMove={(e) => {
                        if (cutterDragTargetRef.current) {
                          updateMarkerFromCanvasPointer(e.clientX, cutterDragTargetRef.current);
                        }
                      }}
                      onPointerUp={() => {
                        cutterDragTargetRef.current = null;
                      }}
                      onPointerCancel={() => {
                        cutterDragTargetRef.current = null;
                      }}
                      className="w-full h-36 rounded-xl shadow-[inset_0_2px_10px_rgba(0,0,0,0.92)] cursor-crosshair touch-none block bg-[#000000]"
                    />
                  </div>

                  {/* Dual Precision Start & End Trim Controls */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {/* Start Point Control */}
                    <div className="p-3.5 rounded-xl bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(16,185,129,0.22),0_8px_18px_rgba(0,0,0,0.75)] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-emerald-300">
                          {isAr ? 'نقطة البداية (Start)' : 'Start Point'}
                        </span>
                        <span className="text-xs font-mono font-black tabular-nums text-emerald-200" dir="ltr">
                          {formatTimeMs(cutterStartMs)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={Math.max(0, cutterEndMs - 20)}
                        step={1}
                        value={cutterStartMs}
                        onChange={(e) => setCutterStartMs(Number(e.target.value))}
                        className="w-full accent-emerald-400 cursor-pointer"
                      />
                      <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono">
                        <button
                          type="button"
                          onClick={() => nudgeCutterStartMs(-10)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-slate-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Minus className="w-3 h-3" />
                          <span>10ms</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeCutterStartMs(-1)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-slate-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Minus className="w-3 h-3" />
                          <span>1ms</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeCutterStartMs(1)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(16,185,129,0.22)] text-emerald-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" />
                          <span>1ms</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeCutterStartMs(10)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(16,185,129,0.22)] text-emerald-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" />
                          <span>10ms</span>
                        </button>
                      </div>
                    </div>

                    {/* End Point Control */}
                    <div className="p-3.5 rounded-xl bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(244,63,94,0.22),0_8px_18px_rgba(0,0,0,0.75)] space-y-2.5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-black text-rose-300">
                          {isAr ? 'نقطة النهاية (End)' : 'End Point'}
                        </span>
                        <span className="text-xs font-mono font-black tabular-nums text-rose-200" dir="ltr">
                          {formatTimeMs(cutterEndMs)}
                        </span>
                      </div>
                      <input
                        type="range"
                        min={Math.min(cutterAudio.durationMs, cutterStartMs + 20)}
                        max={cutterAudio.durationMs}
                        step={1}
                        value={cutterEndMs}
                        onChange={(e) => setCutterEndMs(Number(e.target.value))}
                        className="w-full accent-rose-400 cursor-pointer"
                      />
                      <div className="grid grid-cols-4 gap-1.5 text-[11px] font-mono">
                        <button
                          type="button"
                          onClick={() => nudgeCutterEndMs(-10)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-slate-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Minus className="w-3 h-3" />
                          <span>10ms</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeCutterEndMs(-1)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-slate-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Minus className="w-3 h-3" />
                          <span>1ms</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeCutterEndMs(1)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(244,63,94,0.22)] text-rose-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" />
                          <span>1ms</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => nudgeCutterEndMs(10)}
                          className="py-1.5 rounded-lg bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(244,63,94,0.22)] text-rose-200 inline-flex items-center justify-center gap-0.5"
                        >
                          <Plus className="w-3 h-3" />
                          <span>10ms</span>
                        </button>
                      </div>
                    </div>
                  </div>

                  {/* Seamless Loop Preview & Direct 44.1kHz 16-bit WAV Export */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                    <button
                      type="button"
                      onClick={handleToggleCutterLoopPreview}
                      className={`px-4 py-3.5 rounded-xl font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 transition-all active-press ${
                        isCutterPlaying
                          ? 'bg-emerald-500/25 ring-1 ring-emerald-400 text-emerald-200 shadow-lg shadow-emerald-500/15'
                          : 'bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.22)] text-[#BAE6FD]'
                      }`}
                    >
                      {isCutterPlaying ? (
                        <Square className="w-4 h-4 fill-current shrink-0" />
                      ) : (
                        <Repeat className="w-4 h-4 shrink-0 text-emerald-400" />
                      )}
                      <span>
                        {isCutterPlaying
                          ? isAr
                            ? '■ إيقاف تجربة الدورة'
                            : '■ Stop Loop Preview'
                          : isAr
                          ? '▶ تشغيل وتجربة الدورة (Seamless Loop)'
                          : '▶ Seamless Loop Preview'}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isCutterExporting || cutterEndMs - cutterStartMs < 20}
                      onClick={handleExportCroppedLoopWav}
                      className="hardware-keycap-gold active-press px-4 py-3.5 rounded-xl text-[#0B0D12] font-black text-xs sm:text-sm inline-flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                      <Download className="w-4 h-4 shrink-0" />
                      <span>
                        {isCutterExporting
                          ? isAr
                            ? 'جاري التحويل والتصدير...'
                            : 'Converting & Exporting...'
                          : isAr
                          ? 'تصدير WAV للأورج (44.1kHz 16-bit)'
                          : 'Export Cut as 44.1kHz 16-bit WAV'}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Individual Sound / Performance Binary Inspector Modal */}
      {soundInspection && (
        <div className="fixed inset-0 z-50 bg-[#000000]/88 backdrop-blur-sm flex items-center justify-center p-3">
          <div className="oled-metal-panel rounded-2xl p-4 sm:p-5 max-w-2xl w-full max-h-[88dvh] flex flex-col space-y-3 shadow-[inset_0_1px_0_rgba(56,189,248,0.2),0_24px_56px_rgba(0,0,0,0.92)]">
            <div className="flex items-start justify-between gap-2 pb-2.5">
              <div>
                <h3 className="text-sm sm:text-base font-black text-[#BAE6FD] flex items-center gap-2">
                  <Music2 className="w-4 h-4 text-[#38BDF8] shrink-0" />
                  <span>
                    {isAr
                      ? `الأصوات الفردية داخل ${soundInspection.entry.fileName}`
                      : `Individual Sounds inside ${soundInspection.entry.fileName}`}
                  </span>
                </h3>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                  {soundInspection.bankLabel} · MSB {soundInspection.msb} / LSB {soundInspection.lsb} ·{' '}
                  {soundInspection.sounds.length} {isAr ? 'صوت مكتشف' : 'sound(s) found'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSoundInspection(null);
                  setSelectedIndividualSoundIds(new Set());
                }}
                className="text-slate-400 hover:text-white p-1"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Search & Batch Controls */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={soundInspectorSearch}
                  onChange={(e) => setSoundInspectorSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث باسم الصوت أو رقمه...' : 'Filter by sound name or #...'}
                  className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-[#38BDF8]"
                />
              </div>
              <button
                type="button"
                disabled={filteredInspectorSounds.length === 0}
                onClick={() =>
                  setSelectedIndividualSoundIds((prev) => {
                    const next = new Set(prev);
                    filteredInspectorSounds.forEach((s) => next.add(s.id));
                    return next;
                  })
                }
                className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[11px] font-bold text-slate-200 disabled:opacity-40 whitespace-nowrap"
              >
                {isAr ? 'تحديد الكل' : 'Select All'}
              </button>
              <button
                type="button"
                disabled={selectedIndividualSoundIds.size === 0}
                onClick={() => setSelectedIndividualSoundIds(new Set())}
                className="px-2.5 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-[11px] font-bold text-slate-400 hover:text-white disabled:opacity-40 whitespace-nowrap"
              >
                {isAr ? 'إلغاء' : 'Clear'}
              </button>
            </div>

            {/* Extracted Individual Sounds List */}
            <div
              className="flex-1 min-h-[200px] max-h-[48dvh] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
              style={{ touchAction: 'pan-y' }}
            >
              {filteredInspectorSounds.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-400 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-xl">
                  {soundInspection.sounds.length === 0
                    ? isAr
                      ? 'لم يتم العثور على أسماء أصوات مقروءة داخل هذا الملف. يمكنك نسخ الملف كاملاً من القائمة الرئيسية.'
                      : 'No readable unencrypted sound slots detected inside this binary file. You can still copy the full bank file.'
                    : isAr
                    ? 'لا توجد أصوات تطابق البحث.'
                    : 'No sounds match your filter.'}
                </div>
              ) : (
                filteredInspectorSounds.map((snd) => {
                  const checked = selectedIndividualSoundIds.has(snd.id);
                  const totalLinkedCount = snd.linkedKmpPaths.length + snd.linkedPcmPaths.length;
                  const playKey = `ind_${snd.id}`;
                  const isPlayingThis = playingSampleId === playKey;
                  const isBusyThis =
                    busyWavId === playKey || busyWavId === `ind_exp_${snd.id}`;
                  return (
                    <div
                      key={snd.id}
                      className={`w-full p-2.5 rounded-xl transition-all flex flex-wrap items-center justify-between gap-2 ${
                        checked
                          ? 'bg-[#38BDF8]/15 ring-1 ring-[#38BDF8]/65'
                          : 'bg-[#050507] hover:bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleIndividualSoundSelection(snd.id)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-start"
                      >
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-[#38BDF8] ring-1 ring-[#BAE6FD] text-[#0B0D12]'
                              : 'bg-[#0B0B0E] shadow-[inset_0_1px_4px_rgba(0,0,0,0.85)]'
                          }`}
                        >
                          {checked && <Check className="w-3 h-3 stroke-[3]" />}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-black text-[#BAE6FD] truncate" dir="ltr">
                            #{String(snd.programNumber).padStart(2, '0')} · {snd.name}
                          </div>
                          <div className="text-[10px] text-slate-400 font-mono truncate">
                            {snd.locationLabel}
                          </div>
                        </div>
                      </button>

                      <div className="flex flex-wrap items-center justify-end gap-1.5 shrink-0 font-mono tabular-nums text-[10px]">
                        {totalLinkedCount > 0 ? (
                          <>
                            <span className="px-2 py-0.5 rounded bg-[#38BDF8]/15 text-[#BAE6FD]">
                              {snd.linkedKmpPaths.length} KMP · {snd.linkedPcmPaths.length} PCM (
                              {formatFileSize(snd.linkedSamplesBytes)})
                            </span>
                            <button
                              type="button"
                              disabled={isBusyThis}
                              onClick={() => handlePreviewIndividualSoundWav(snd)}
                              className={`px-2 py-1 rounded-lg font-sans font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap ${
                                isPlayingThis
                                  ? 'bg-emerald-500/25 ring-1 ring-emerald-400 text-emerald-200'
                                  : 'bg-sky-500/15 hover:bg-sky-500/30 shadow-[inset_0_1px_0_rgba(56,189,248,0.25)] text-sky-200'
                              } disabled:opacity-50`}
                              title={isAr ? 'استماع للعينة الحقيقية قبل التصدير' : 'Preview extracted WAV audio'}
                            >
                              {isPlayingThis ? (
                                <Square className="w-3 h-3 fill-current" />
                              ) : (
                                <Play className="w-3 h-3 fill-current" />
                              )}
                              <span>
                                {isPlayingThis
                                  ? isAr
                                    ? 'إيقاف'
                                    : 'Stop'
                                  : isAr
                                  ? 'استماع'
                                  : 'Listen'}
                              </span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusyThis}
                              onClick={() => handleExportIndividualSoundWav(snd)}
                              className="px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 shadow-[inset_0_1px_0_rgba(16,185,129,0.28)] text-emerald-200 font-sans font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                              title={isAr ? 'تصدير .WAV حقيقي للأورج' : 'Export real .WAV for keyboard'}
                            >
                              <Download className="w-3 h-3" />
                              <span>{isAr ? 'تصدير .WAV' : 'Export .WAV'}</span>
                            </button>
                          </>
                        ) : (
                          <span className="text-slate-500">
                            {isAr ? 'داخلي / بدون PCM' : 'Internal / No PCM'}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Footer Action */}
            <div className="pt-2.5 flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-[#BAE6FD] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={includeDependencies}
                  onChange={(e) => setIncludeDependencies(e.target.checked)}
                  className="accent-[#38BDF8] w-3.5 h-3.5"
                />
                <span>
                  {isAr
                    ? 'نسخ MULTISMP و PCM الخاصة بالأصوات المحددة فقط'
                    : 'Copy MULTISMP & PCM for selected sounds only'}
                </span>
              </label>

              <button
                type="button"
                disabled={selectedIndividualSoundIds.size === 0}
                onClick={handleCopySelectedIndividualSounds}
                className="hardware-keycap-gold active-press px-4 py-2 rounded-xl text-[#0B0D12] font-black text-xs inline-flex items-center gap-1.5 disabled:opacity-40 whitespace-nowrap"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>
                  {isAr
                    ? `نسخ الأصوات المحددة إلى السيت الهدف (${selectedIndividualSoundIds.size})`
                    : `Copy Selected Sounds to Target (${selectedIndividualSoundIds.size})`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Real Korg PCM/KMP -> WAV Extractor & Audio Preview Modal */}
      {pcmExtractorResult && (
        <div className="fixed inset-0 z-50 bg-[#000000]/88 backdrop-blur-sm flex items-center justify-center p-3">
          <div className="oled-metal-panel rounded-2xl p-4 sm:p-5 max-w-2xl w-full max-h-[88dvh] flex flex-col space-y-3 shadow-[inset_0_1px_0_rgba(16,185,129,0.28),0_24px_56px_rgba(0,0,0,0.92)]">
            <div className="flex items-start justify-between gap-2 pb-2.5">
              <div>
                <h3 className="text-sm sm:text-base font-black text-emerald-300 flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>
                    {isAr
                      ? `مستخرج العينات الحقيقية (.WAV) — ${pcmExtractorResult.sourceEntry.fileName}`
                      : `Real Audio Extractor (.WAV) — ${pcmExtractorResult.sourceEntry.fileName}`}
                  </span>
                </h3>
                <div className="text-[11px] text-slate-400 font-mono mt-0.5">
                  16-bit Little-Endian Mono · 44100 Hz RIFF/WAVE ·{' '}
                  {pcmExtractorResult.samples.length}{' '}
                  {isAr ? 'عينة صوتية حقيقية' : 'real audio sample(s)'}
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  stopWavPreview();
                  setPcmExtractorResult(null);
                }}
                className="text-slate-400 hover:text-white p-1"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {pcmExtractorResult.samples.length > 0 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute top-1/2 -translate-y-1/2 start-3 pointer-events-none" />
                <input
                  type="text"
                  value={pcmExtractorSearch}
                  onChange={(e) => setPcmExtractorSearch(e.target.value)}
                  placeholder={isAr ? 'ابحث باسم العينة الصوتية...' : 'Filter extracted samples...'}
                  className="w-full ps-8 pe-3 py-1.5 rounded-lg bg-[#050507] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85)] text-xs text-white placeholder:text-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-400"
                />
              </div>
            )}

            <div
              className="flex-1 min-h-[200px] max-h-[50dvh] overflow-y-auto space-y-1.5 pe-1 stage-smooth-surface"
              style={{ touchAction: 'pan-y' }}
            >
              {pcmExtractorResult.samples.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-[#BAE6FD] bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-xl space-y-1.5">
                  <AlertTriangle className="w-6 h-6 text-[#38BDF8] mx-auto" />
                  <div>
                    {isAr
                      ? pcmExtractorResult.errorAr || 'تعذر استخراج عينات غير مشفرة من هذا الملف.'
                      : pcmExtractorResult.errorEn || 'Could not extract unencrypted samples from this file.'}
                  </div>
                </div>
              ) : filteredExtractorSamples.length === 0 ? (
                <div className="py-10 px-4 text-center text-xs text-slate-400 bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-xl">
                  {isAr ? 'لا توجد عينات تطابق البحث.' : 'No extracted samples match your filter.'}
                </div>
              ) : (
                filteredExtractorSamples.map((sample) => {
                  const isPlayingThis = playingSampleId === sample.id;
                  const isBusyExport = busyWavId === `sample_export_${sample.id}`;
                  return (
                    <div
                      key={sample.id}
                      className={`p-2.5 rounded-xl transition-all flex flex-wrap items-center justify-between gap-2 ${
                        isPlayingThis
                          ? 'bg-emerald-500/15 ring-1 ring-emerald-400/70'
                          : 'bg-[#050507] hover:bg-[#0B0B0E] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                      }`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <div className="text-xs font-black text-white truncate" dir="ltr">
                            {sample.displayTitle || sample.name}
                          </div>
                          {sample.rootKeyLabel && (
                            <span
                              className="shrink-0 rounded-md bg-[#38BDF8]/15 text-[#BAE6FD] font-black px-1.5 py-0.5 text-[10px] font-mono tabular-nums whitespace-nowrap"
                              dir="auto"
                            >
                              {isAr ? `درجة: ${sample.rootKeyLabel}` : `Root: ${sample.rootKeyLabel}`}
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-400 font-mono tabular-nums flex flex-wrap gap-x-2 mt-0.5">
                          <span>{sample.durationSeconds.toFixed(2)}s</span>
                          <span>· {sample.sizeKb.toFixed(1)} KB WAV</span>
                          <span>
                            · {sample.sourceSampleRate !== 44100 ? `${sample.sourceSampleRate}→44100 Hz` : '44100 Hz'} 16-bit Mono
                          </span>
                          {sample.wasDecompressed && (
                            <span className="text-emerald-300">· ZLIB Decompressed</span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => playExtractedWavSample(sample.id, sample)}
                          className={`px-2.5 py-1.5 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 whitespace-nowrap ${
                            isPlayingThis
                              ? 'bg-emerald-500/25 ring-1 ring-emerald-400 text-emerald-200'
                              : 'bg-sky-500/15 hover:bg-sky-500/30 shadow-[inset_0_1px_0_rgba(56,189,248,0.25)] text-sky-200'
                          }`}
                        >
                          {isPlayingThis ? (
                            <Square className="w-3 h-3 fill-current" />
                          ) : (
                            <Play className="w-3 h-3 fill-current" />
                          )}
                          <span>
                            {isPlayingThis
                              ? isAr
                                ? 'إيقاف'
                                : 'Stop'
                              : isAr
                              ? 'استماع'
                              : 'Listen'}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={isBusyExport}
                          onClick={() => handleExportSampleDirectWav(sample)}
                          className="hardware-keycap-gold active-press px-2.5 py-1.5 rounded-lg text-[#0B0D12] font-black text-[11px] inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                        >
                          <Download className="w-3 h-3" />
                          <span>{isAr ? 'تصدير .WAV' : 'Export .WAV'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="pt-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>
                {isAr
                  ? 'طريقة الاستيراد في الأورج: Sound ← Record ← Menu ← Import WAV (Mono 44100 Hz 16-bit)'
                  : 'Import on Keyboard: Sound → Record → Menu → Import WAV (Mono 44100 Hz 16-bit)'}
              </span>
              <button
                type="button"
                onClick={() => {
                  stopWavPreview();
                  setPcmExtractorResult(null);
                }}
                className="px-3 py-1.5 rounded-lg bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] text-xs font-bold text-slate-200"
              >
                {isAr ? 'إغلاق' : 'Close'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
