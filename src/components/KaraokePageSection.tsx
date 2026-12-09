import React, { useState, useEffect, useRef, useCallback } from 'react';
import {
  KaraokeTrackRecord,
  KaraokeRecordingRecord,
  listKaraokeTracks,
  getKaraokeTrackById,
  saveKaraokeTrack,
  updateKaraokeTrackLyrics,
  deleteKaraokeTrack,
  listKaraokeRecordings,
  saveKaraokeRecording,
  deleteKaraokeRecording,
  getSavedActiveKaraokeTrackId,
  setSavedActiveKaraokeTrackId,
  getSavedScratchLyrics,
  setSavedScratchLyrics,
} from '../services/karaokeDb';
import {
  Upload,
  Play,
  Pause,
  Square,
  Repeat,
  Volume2,
  VolumeX,
  MicOff,
  Mic,
  FileAudio,
  FileVideo,
  Trash2,
  FileText,
  Gauge,
  Plus,
  Minus,
  Download,
  Sliders,
  Link2,
  FolderOpen,
  Share2,
  CheckCircle2,
} from 'lucide-react';
import type { KaraokePipActions, KaraokePipStatus } from './FloatingPipWindow';
import { ensureNativeAudioPermission } from '../utils/microphonePermission';

interface KorgAndroidAudioInterface {
  isAvailable?: () => boolean;
  saveAudioToDownloads?: (base64Data: string, filename: string, mimeType: string) => string;
  shareAudioFile?: (base64Data: string, filename: string, mimeType: string) => string;
}

declare global {
  interface Window {
    KorgAndroidAudio?: KorgAndroidAudioInterface;
  }
}

interface KaraokePageSectionProps {
  lang: 'ar' | 'en';
  isActiveTab?: boolean;
  pipEnabled?: boolean;
  onTogglePip?: () => void;
  onPipStateChange?: (status: KaraokePipStatus) => void;
  pipActionsRef?: React.MutableRefObject<KaraokePipActions | null>;
}

interface WebAudioKaraokeGraph {
  ctx: AudioContext;
  source: MediaElementAudioSourceNode;
  normalGain: GainNode;
  vocalRemoveSum: GainNode;
  masterGain: GainNode;
  songRecGain: GainNode;
  micRecGain: GainNode;
  recordMixCompressor: DynamicsCompressorNode;
  recAnalyser: AnalyserNode;
  recordDest: MediaStreamAudioDestinationNode;
}

interface RecordingUiItem {
  id: string;
  url: string;
  blob: Blob;
  filename: string;
  mimeType: string;
  size: number;
  durationSec: number;
  savedFolder?: string;
  createdAt: number;
}

const SPEED_PRESETS = [0.75, 0.85, 1.0, 1.15, 1.25];

const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|mkv|avi)$/i;

const formatTime = (sec: number): string => {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
};

const formatBytes = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
};

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode audio blob'));
      }
    };
    reader.onerror = () => reject(reader.error || new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });

export const KaraokePageSection: React.FC<KaraokePageSectionProps> = ({
  lang,
  isActiveTab = true,
  pipEnabled = false,
  onTogglePip,
  onPipStateChange,
  pipActionsRef,
}) => {
  const isAr = lang === 'ar';

  const [tracks, setTracks] = useState<KaraokeTrackRecord[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(() => getSavedActiveKaraokeTrackId());
  const [activeObjectUrl, setActiveObjectUrl] = useState<string | null>(null);
  const [isLoadingDb, setIsLoadingDb] = useState<boolean>(true);
  const [isImporting, setIsImporting] = useState<boolean>(false);

  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isLoop, setIsLoop] = useState<boolean>(() => {
    try {
      return localStorage.getItem('korg_karaoke_loop') === 'true';
    } catch {
      return false;
    }
  });
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1.0);
  const [volume, setVolume] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('korg_karaoke_volume'));
      return Number.isFinite(n) && n >= 0 && n <= 1 ? n : 1.0;
    } catch {
      return 1.0;
    }
  });
  const [vocalRemoverOn, setVocalRemoverOn] = useState<boolean>(false);
  const [isRecordingMix, setIsRecordingMix] = useState<boolean>(false);
  const [recordingSeconds, setRecordingSeconds] = useState<number>(0);
  const [mixBalance, setMixBalance] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem('korg_karaoke_mix_balance'));
      return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 50;
    } catch {
      return 50;
    }
  });
  const [recordings, setRecordings] = useState<RecordingUiItem[]>([]);
  const [activeRecId, setActiveRecId] = useState<string | null>(null);
  const [isRecPlaying, setIsRecPlaying] = useState<boolean>(false);
  const [recPlayTime, setRecPlayTime] = useState<number>(0);
  const [recPlayDuration, setRecPlayDuration] = useState<number>(0);
  const [recInputLevel, setRecInputLevel] = useState<number>(0);
  const [lyricsText, setLyricsText] = useState<string>(() => getSavedScratchLyrics());
  const [lyricsFontSize, setLyricsFontSize] = useState<number>(16);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [showAltLoader, setShowAltLoader] = useState<boolean>(false);
  const [directUrlInput, setDirectUrlInput] = useState<string>('');
  const [isLoadingUrl, setIsLoadingUrl] = useState<boolean>(false);
  const [directStreamTrack, setDirectStreamTrack] = useState<{
    url: string;
    name: string;
    isVideo: boolean;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const mediaRef = useRef<HTMLVideoElement>(null);
  const recAudioRef = useRef<HTMLAudioElement>(null);
  const audioGraphRef = useRef<WebAudioKaraokeGraph | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const micSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const micFilterRef = useRef<BiquadFilterNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const recordingTimerRef = useRef<number | null>(null);
  const recordingSecondsRef = useRef<number>(0);
  const recMeterRafRef = useRef<number | null>(null);
  const recordingsRef = useRef<RecordingUiItem[]>([]);
  const lyricsSaveTimerRef = useRef<number | null>(null);
  const pointerActionRef = useRef<string | null>(null);

  const songRecWeight = mixBalance <= 50 ? 1.0 : Math.max(0.15, 1.0 - ((mixBalance - 50) / 50) * 0.85);
  const organRecWeight = mixBalance >= 50 ? 1.0 : Math.max(0.15, 1.0 - ((50 - mixBalance) / 50) * 0.85);
  // Scale mastered track down slightly & boost live mic/organ preamp for studio balance
  const effectiveSongRecGain = songRecWeight * 0.65;
  const effectiveOrganRecGain = organRecWeight * 1.85;

  const activeTrack = tracks.find((t) => t.id === activeTrackId) || null;
  const effectiveMediaUrl = directStreamTrack ? directStreamTrack.url : activeObjectUrl;
  const effectiveIsVideo = directStreamTrack ? directStreamTrack.isVideo : Boolean(activeTrack?.isVideo);
  const effectiveTrackName = directStreamTrack ? directStreamTrack.name : activeTrack?.name || null;
  const activeRecording = recordings.find((r) => r.id === activeRecId) || recordings[0] || null;

  useEffect(() => {
    recordingsRef.current = recordings;
  }, [recordings]);

  const showNotice = useCallback((msg: string) => {
    setStatusNotice(msg);
    window.setTimeout(() => setStatusNotice(null), 3200);
  }, []);

  // Load saved media tracks and recorded mixes from IndexedDB on mount
  useEffect(() => {
    let mounted = true;
    listKaraokeTracks()
      .then((saved) => {
        if (!mounted) return;
        setTracks(saved);
        if (saved.length > 0) {
          const savedId = getSavedActiveKaraokeTrackId();
          const chosen = (savedId && saved.find((t) => t.id === savedId)) || saved[0];
          setActiveTrackId(chosen.id);
          setSavedActiveKaraokeTrackId(chosen.id);
          setLyricsText(chosen.lyrics || getSavedScratchLyrics());
        }
      })
      .finally(() => {
        if (mounted) setIsLoadingDb(false);
      });

    listKaraokeRecordings().then((savedRecs) => {
      if (!mounted || savedRecs.length === 0) return;
      const hydrated: RecordingUiItem[] = savedRecs.map((r) => ({
        ...r,
        url: URL.createObjectURL(r.blob),
      }));
      setRecordings(hydrated);
      setActiveRecId(hydrated[0].id);
    });

    return () => {
      mounted = false;
    };
  }, []);

  // Manage Blob Object URL for currently selected track
  useEffect(() => {
    if (!activeTrack) {
      setActiveObjectUrl(null);
      setIsPlaying(false);
      setCurrentTime(0);
      setDuration(0);
      return;
    }
    const url = URL.createObjectURL(activeTrack.blob);
    setActiveObjectUrl(url);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setLyricsText(activeTrack.lyrics ?? '');
    setSavedActiveKaraokeTrackId(activeTrack.id);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [activeTrack?.id]);

  // Persist loop & volume settings
  useEffect(() => {
    try { localStorage.setItem('korg_karaoke_loop', String(isLoop)); } catch {}
    if (mediaRef.current) {
      mediaRef.current.loop = isLoop;
    }
  }, [isLoop]);

  useEffect(() => {
    try { localStorage.setItem('korg_karaoke_volume', String(volume)); } catch {}
    if (audioGraphRef.current) {
      if (mediaRef.current) {
        mediaRef.current.muted = false;
        mediaRef.current.volume = 1.0;
      }
      audioGraphRef.current.masterGain.gain.value = volume;
    } else if (mediaRef.current) {
      mediaRef.current.muted = false;
      mediaRef.current.volume = Math.min(1, Math.max(0, volume));
    }
  }, [volume]);

  useEffect(() => {
    try { localStorage.setItem('korg_karaoke_mix_balance', String(mixBalance)); } catch {}
    if (audioGraphRef.current) {
      audioGraphRef.current.songRecGain.gain.value = effectiveSongRecGain;
      audioGraphRef.current.micRecGain.gain.value = effectiveOrganRecGain;
    }
  }, [mixBalance, effectiveSongRecGain, effectiveOrganRecGain]);

  useEffect(() => {
    const el = mediaRef.current as (HTMLVideoElement & { preservesPitch?: boolean; webkitPreservesPitch?: boolean }) | null;
    if (!el) return;
    el.muted = false;
    if (!audioGraphRef.current) {
      el.volume = Math.min(1, Math.max(0, volume));
    } else {
      el.volume = 1.0;
    }
    el.playbackRate = playbackRate;
    if ('preservesPitch' in el) el.preservesPitch = true;
    if ('webkitPreservesPitch' in el) el.webkitPreservesPitch = true;
  }, [playbackRate, activeObjectUrl, volume]);

  // Apply Vocal Remover (L - R Phase Inversion) gain switch
  useEffect(() => {
    const g = audioGraphRef.current;
    if (!g) return;
    if (vocalRemoverOn) {
      g.normalGain.gain.value = 0;
      g.vocalRemoveSum.gain.value = 1.15;
    } else {
      g.normalGain.gain.value = 1;
      g.vocalRemoveSum.gain.value = 0;
    }
  }, [vocalRemoverOn]);

  // Cleanup Web Audio context, Mic stream, and recording resources on unmount
  useEffect(() => {
    return () => {
      if (lyricsSaveTimerRef.current !== null) {
        clearTimeout(lyricsSaveTimerRef.current);
      }
      if (recordingTimerRef.current !== null) {
        clearInterval(recordingTimerRef.current);
      }
      if (recMeterRafRef.current !== null) {
        cancelAnimationFrame(recMeterRafRef.current);
      }
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try { mediaRecorderRef.current.stop(); } catch {}
      }
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
      if (audioGraphRef.current) {
        audioGraphRef.current.ctx.close().catch(() => {});
        audioGraphRef.current = null;
      }
      recordingsRef.current.forEach((rec) => {
        try { URL.revokeObjectURL(rec.url); } catch {}
      });
    };
  }, []);

  // Immediately close Karaoke internal Web Audio mixer when leaving Karaoke tab (Pure MIDI mode)
  useEffect(() => {
    if (isActiveTab) return;
    try {
      mediaRef.current?.pause();
    } catch {}
    try {
      recAudioRef.current?.pause();
    } catch {}
    setIsPlaying(false);
    setIsRecPlaying(false);
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
    if (recordingTimerRef.current !== null) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    setIsRecordingMix(false);
    if (micFilterRef.current) {
      try { micFilterRef.current.disconnect(); } catch {}
      micFilterRef.current = null;
    }
    if (micSourceRef.current) {
      try { micSourceRef.current.disconnect(); } catch {}
      micSourceRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (audioGraphRef.current) {
      try {
        audioGraphRef.current.ctx.close().catch(() => {});
      } catch {}
      audioGraphRef.current = null;
    }
  }, [isActiveTab]);

  // Initialize Web Audio API graph ONLY when Vocal Remover (L-R) or Full Mix Recording is activated
  const ensureAudioGraph = useCallback(async () => {
    const el = mediaRef.current;
    if (!el) return null;

    // Force media element at 100% unmuted so masterGain controls speakers while songRecGain always receives full track clarity
    el.muted = false;
    el.defaultMuted = false;
    el.volume = 1.0;

    if (audioGraphRef.current) {
      await audioGraphRef.current.ctx.resume().catch(() => {});
      return audioGraphRef.current;
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return null;

      const ctx = new AudioCtx();
      await ctx.resume().catch(() => {});

      const source = ctx.createMediaElementSource(el);
      const splitter = ctx.createChannelSplitter(2);
      const merger = ctx.createChannelMerger(2);

      const normalGain = ctx.createGain();
      const leftGain = ctx.createGain();
      const rightInvertGain = ctx.createGain();
      const vocalRemoveSum = ctx.createGain();
      const songBus = ctx.createGain();
      const masterGain = ctx.createGain();

      // Recording mix bus (combines active Song/Video + Organ/Mic without mic feedback to speakers)
      const songRecGain = ctx.createGain();
      const micRecGain = ctx.createGain();
      const recordMixCompressor = ctx.createDynamicsCompressor();
      recordMixCompressor.threshold.value = -8;
      recordMixCompressor.knee.value = 12;
      recordMixCompressor.ratio.value = 4;
      recordMixCompressor.attack.value = 0.003;
      recordMixCompressor.release.value = 0.2;

      const recAnalyser = ctx.createAnalyser();
      recAnalyser.fftSize = 256;
      recAnalyser.smoothingTimeConstant = 0.65;

      const recordDest = ctx.createMediaStreamDestination();

      leftGain.gain.value = 1;
      rightInvertGain.gain.value = -1; // Phase inversion: L - R cancels centered lead vocals
      masterGain.gain.value = volume;
      songRecGain.gain.value = effectiveSongRecGain;
      micRecGain.gain.value = effectiveOrganRecGain;

      if (vocalRemoverOn) {
        normalGain.gain.value = 0;
        vocalRemoveSum.gain.value = 1.15;
      } else {
        normalGain.gain.value = 1;
        vocalRemoveSum.gain.value = 0;
      }

      // Path 1: Normal Stereo -> songBus
      source.connect(normalGain);
      normalGain.connect(songBus);

      // Path 2: Vocal Remover (L + (-R) -> centered mono in both L & R channels) -> songBus
      source.connect(splitter);
      splitter.connect(leftGain, 0);
      splitter.connect(rightInvertGain, 1);
      leftGain.connect(vocalRemoveSum);
      rightInvertGain.connect(vocalRemoveSum);
      vocalRemoveSum.connect(merger, 0, 0);
      vocalRemoveSum.connect(merger, 0, 1);
      merger.connect(songBus);

      // Output to device speakers/headphones
      songBus.connect(masterGain);
      masterGain.connect(ctx.destination);

      // Output copy to Full Mix Recorder + live analyser meter
      songBus.connect(songRecGain);
      songRecGain.connect(recordMixCompressor);
      micRecGain.connect(recordMixCompressor);
      recordMixCompressor.connect(recAnalyser);
      recordMixCompressor.connect(recordDest);

      const graph: WebAudioKaraokeGraph = {
        ctx,
        source,
        normalGain,
        vocalRemoveSum,
        masterGain,
        songRecGain,
        micRecGain,
        recordMixCompressor,
        recAnalyser,
        recordDest,
      };
      audioGraphRef.current = graph;
      return graph;
    } catch {
      return null;
    }
  }, [vocalRemoverOn, volume, effectiveSongRecGain, effectiveOrganRecGain]);

  const handleFilesSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;

    setIsImporting(true);
    try {
      const files = Array.from(fileList);
      let lastAdded: KaraokeTrackRecord | null = null;
      const newRecords: KaraokeTrackRecord[] = [];

      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const isVideo =
          file.type.startsWith('video/') || VIDEO_EXT_RE.test(file.name);
        const record: KaraokeTrackRecord = {
          id: `kar_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          mimeType: file.type || (isVideo ? 'video/mp4' : 'audio/mpeg'),
          size: file.size,
          isVideo,
          blob: file,
          lyrics: '',
          addedAt: Date.now() + i,
        };
        await saveKaraokeTrack(record);
        newRecords.push(record);
        lastAdded = record;
      }

      setDirectStreamTrack(null);
      setTracks((prev) => [...newRecords.reverse(), ...prev]);
      if (lastAdded) {
        setActiveTrackId(lastAdded.id);
        setSavedActiveKaraokeTrackId(lastAdded.id);
      }
      setShowAltLoader(false);
      showNotice(
        isAr
          ? `تم حفظ ${files.length} ملف في ذاكرة التطبيق بنجاح`
          : `Saved ${files.length} file(s) to IndexedDB`
      );
    } catch {
      showNotice(
        isAr
          ? 'تعذر حفظ الملف، يرجى المحاولة مرة أخرى'
          : 'Could not save file to IndexedDB'
      );
    } finally {
      setIsImporting(false);
      e.target.value = '';
    }
  };

  const handleLoadDirectUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = directUrlInput.trim();
    if (!raw) return;

    let cleanName = 'Direct_Track';
    try {
      const parsed = new URL(raw);
      const lastSeg = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
      if (lastSeg) cleanName = lastSeg;
    } catch {
      showNotice(isAr ? 'يرجى إدخال رابط صوتي أو فيديو صحيح' : 'Please enter a valid audio/video URL');
      return;
    }

    const guessedVideo = VIDEO_EXT_RE.test(cleanName) || VIDEO_EXT_RE.test(raw);
    setIsLoadingUrl(true);
    try {
      const res = await fetch(raw);
      if (!res.ok) throw new Error('HTTP error');
      const blob = await res.blob();
      if (!blob || blob.size === 0) throw new Error('Empty blob');
      const isVideo = blob.type.startsWith('video/') || guessedVideo;
      const record: KaraokeTrackRecord = {
        id: `kar_url_${Date.now()}`,
        name: cleanName,
        mimeType: blob.type || (isVideo ? 'video/mp4' : 'audio/mpeg'),
        size: blob.size,
        isVideo,
        blob,
        lyrics: '',
        addedAt: Date.now(),
      };
      await saveKaraokeTrack(record);
      setDirectStreamTrack(null);
      setTracks((prev) => [record, ...prev]);
      setActiveTrackId(record.id);
      setSavedActiveKaraokeTrackId(record.id);
      setDirectUrlInput('');
      setShowAltLoader(false);
      showNotice(isAr ? 'تم تحميل وحفظ الملف من الرابط بنجاح' : 'Loaded & saved URL to IndexedDB');
    } catch {
      // Fallback: stream URL directly if remote server blocks CORS fetch
      setDirectStreamTrack({ url: raw, name: cleanName, isVideo: guessedVideo });
      setCurrentTime(0);
      setDuration(0);
      setIsPlaying(false);
      setShowAltLoader(false);
      showNotice(isAr ? 'تم ربط الرابط للتشغيل المباشر' : 'Direct stream URL ready to play');
    } finally {
      setIsLoadingUrl(false);
    }
  };

  const ensureMediaReadyAndPlay = async (el: HTMLVideoElement): Promise<boolean> => {
    // Always force unmuted full speaker output immediately before load/play
    el.muted = false;
    el.defaultMuted = false;
    el.volume = 1.0;

    // If blob URL expired or media element hasn't loaded metadata yet, reload from IndexedDB
    if ((el.readyState === 0 || el.error || !el.currentSrc) && !directStreamTrack && activeTrackId) {
      try {
        const freshRecord = await getKaraokeTrackById(activeTrackId);
        if (freshRecord && freshRecord.blob) {
          const freshUrl = URL.createObjectURL(freshRecord.blob);
          setActiveObjectUrl((prevUrl) => {
            if (prevUrl && prevUrl !== freshUrl) {
              try { URL.revokeObjectURL(prevUrl); } catch {}
            }
            return freshUrl;
          });
          el.src = freshUrl;
          el.muted = false;
          el.defaultMuted = false;
          el.volume = 1.0;
          el.load();

          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              el.removeEventListener('loadeddata', finish);
              el.removeEventListener('canplay', finish);
              el.removeEventListener('error', finish);
              resolve();
            };
            el.addEventListener('loadeddata', finish, { once: true });
            el.addEventListener('canplay', finish, { once: true });
            el.addEventListener('error', finish, { once: true });
            window.setTimeout(finish, 2000);
          });
        }
      } catch {
        // Proceed to play attempt with existing src
      }
    }

    el.muted = false;
    el.defaultMuted = false;
    el.volume = 1.0;

    if (audioGraphRef.current) {
      await audioGraphRef.current.ctx.resume().catch(() => {});
      audioGraphRef.current.masterGain.gain.value = Math.min(1, Math.max(0, volume));
    }

    try {
      await el.play();
      if (!audioGraphRef.current) {
        el.volume = Math.min(1, Math.max(0, volume));
      }
      setIsPlaying(true);
      return true;
    } catch {
      setIsPlaying(false);
      return false;
    }
  };

  const handleTogglePlayPause = async () => {
    const el = mediaRef.current;
    if (!el || !effectiveMediaUrl) return;

    if (el.paused) {
      await ensureMediaReadyAndPlay(el);
    } else {
      el.pause();
      setIsPlaying(false);
    }
  };

  const handleStop = () => {
    const el = mediaRef.current;
    if (!el) return;
    el.pause();
    el.currentTime = 0;
    setCurrentTime(0);
    setIsPlaying(false);
  };

  const handleSeek = (val: number) => {
    const el = mediaRef.current;
    if (!el || !Number.isFinite(val)) return;
    el.currentTime = val;
    setCurrentTime(val);
  };

  const handleToggleVocalRemover = async () => {
    const graph = await ensureAudioGraph();
    if (graph) {
      await graph.ctx.resume().catch(() => {});
    }
    setVocalRemoverOn((prev) => {
      const next = !prev;
      showNotice(
        next
          ? isAr
            ? 'تم تفعيل عزل صوت المغني (L - R)'
            : 'Vocal Remover ON (L - R)'
          : isAr
          ? 'تم إيقاف عزل الصوت (ستيريو طبيعي)'
          : 'Vocal Remover OFF (Stereo)'
      );
      return next;
    });
  };

  const saveRecordingToPhone = async (
    rec: RecordingUiItem,
    silentIfBrowser?: boolean
  ): Promise<string | null> => {
    // 1. Native Android APK Bridge (writes straight to public Downloads/KorgKaraoke via MediaStore)
    if (window.KorgAndroidAudio?.saveAudioToDownloads) {
      try {
        const b64 = await blobToBase64(rec.blob);
        const rawRes = window.KorgAndroidAudio.saveAudioToDownloads(b64, rec.filename, rec.mimeType);
        const parsed = JSON.parse(rawRes) as { ok?: boolean; folder?: string; error?: string };
        if (parsed?.ok) {
          const folder = parsed.folder || 'Downloads/KorgKaraoke';
          setRecordings((prev) =>
            prev.map((item) => (item.id === rec.id ? { ...item, savedFolder: folder } : item))
          );
          await saveKaraokeRecording({
            id: rec.id,
            filename: rec.filename,
            mimeType: rec.mimeType,
            size: rec.size,
            durationSec: rec.durationSec,
            blob: rec.blob,
            savedFolder: folder,
            createdAt: rec.createdAt,
          }).catch(() => {});
          showNotice(
            isAr
              ? `✅ تم حفظ التسجيل في الهاتف: ${folder}/${rec.filename}`
              : `✅ Saved to phone: ${folder}/${rec.filename}`
          );
          return folder;
        }
      } catch {
        // Fallback to browser download below
      }
    }

    // 2. Standard browser download (<a download>)
    if (!silentIfBrowser) {
      const link = document.createElement('a');
      link.href = rec.url;
      link.download = rec.filename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showNotice(
        isAr
          ? `تم تنزيل الملف: ${rec.filename} (${formatBytes(rec.size)})`
          : `Downloaded: ${rec.filename} (${formatBytes(rec.size)})`
      );
    }
    return null;
  };

  const shareRecording = async (rec: RecordingUiItem) => {
    // 1. Native Android APK Share Intent (WhatsApp, Telegram, Files, Drive...)
    if (window.KorgAndroidAudio?.shareAudioFile) {
      try {
        const b64 = await blobToBase64(rec.blob);
        const rawRes = window.KorgAndroidAudio.shareAudioFile(b64, rec.filename, rec.mimeType);
        const parsed = JSON.parse(rawRes) as { ok?: boolean; error?: string };
        if (parsed?.ok) {
          return;
        }
      } catch {
        // Fallback to Web Share API
      }
    }

    // 2. Web Share API with File support (Mobile Chrome / Safari)
    try {
      const file = new File([rec.blob], rec.filename, { type: rec.mimeType || 'audio/mp4' });
      const navShare = navigator as Navigator & {
        canShare?: (data: ShareData) => boolean;
      };
      if (typeof navigator.share === 'function' && (!navShare.canShare || navShare.canShare({ files: [file] }))) {
        await navigator.share({
          title: rec.filename,
          files: [file],
        });
        return;
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
    }

    // 3. Final fallback: Save to device
    await saveRecordingToPhone(rec, false);
  };

  const handleToggleRecPlayback = async (rec: RecordingUiItem) => {
    const audio = recAudioRef.current;
    if (!audio) return;

    // Pause main Karaoke track cleanly so recording preview plays clearly
    if (mediaRef.current && !mediaRef.current.paused) {
      mediaRef.current.pause();
      setIsPlaying(false);
    }

    if (activeRecId === rec.id && !audio.paused) {
      audio.pause();
      setIsRecPlaying(false);
      return;
    }

    const isSwitching = activeRecId !== rec.id || audio.src !== rec.url;
    if (isSwitching) {
      setActiveRecId(rec.id);
      setRecPlayTime(0);
      setRecPlayDuration(rec.durationSec || 0);
      audio.src = rec.url;
      audio.load();
    }

    audio.muted = false;
    audio.defaultMuted = false;
    audio.volume = 1.0;

    try {
      await audio.play();
      setIsRecPlaying(true);
    } catch {
      setIsRecPlaying(false);
      showNotice(
        isAr ? 'تعذر تشغيل التسجيل على هذا الجهاز' : 'Could not play recording on this device'
      );
    }
  };

  const handleDeleteRecording = async (rec: RecordingUiItem) => {
    if (activeRecId === rec.id && recAudioRef.current) {
      recAudioRef.current.pause();
      setIsRecPlaying(false);
      setRecPlayTime(0);
    }
    try { URL.revokeObjectURL(rec.url); } catch {}
    await deleteKaraokeRecording(rec.id).catch(() => {});
    setRecordings((prev) => {
      const remaining = prev.filter((r) => r.id !== rec.id);
      if (activeRecId === rec.id) {
        setActiveRecId(remaining[0]?.id ?? null);
      }
      return remaining;
    });
    showNotice(isAr ? 'تم حذف التسجيل' : 'Recording deleted');
  };

  const stopRecLevelMeter = () => {
    if (recMeterRafRef.current !== null) {
      cancelAnimationFrame(recMeterRafRef.current);
      recMeterRafRef.current = null;
    }
    setRecInputLevel(0);
  };

  const startRecLevelMeter = (analyser: AnalyserNode) => {
    stopRecLevelMeter();
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      analyser.getByteTimeDomainData(data);
      let sumSq = 0;
      for (let i = 0; i < data.length; i++) {
        const centered = (data[i] - 128) / 128;
        sumSq += centered * centered;
      }
      const rms = Math.sqrt(sumSq / data.length);
      const pct = Math.min(100, Math.round(rms * 280));
      setRecInputLevel(pct);
      recMeterRafRef.current = requestAnimationFrame(tick);
    };
    recMeterRafRef.current = requestAnimationFrame(tick);
  };

  const stopFullMixRecording = () => {
    if (recordingTimerRef.current !== null) {
      clearInterval(recordingTimerRef.current);
      recordingTimerRef.current = null;
    }
    stopRecLevelMeter();
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecordingMix(false);
  };

  const acquireMicOrLineStream = async (): Promise<MediaStream> => {
    try {
      return await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          channelCount: { ideal: 2 },
        },
        video: false,
      });
    } catch {
      return await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });
    }
  };

  const startFullMixRecording = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      showNotice(
        isAr
          ? 'المتصفح الحالي لا يدعم تسجيل الصوت المباشر'
          : 'Browser does not support live audio recording'
      );
      return;
    }

    // Pause any previous recording playback before starting a new recording
    if (recAudioRef.current && !recAudioRef.current.paused) {
      recAudioRef.current.pause();
      setIsRecPlaying(false);
    }

    try {
      const graph = await ensureAudioGraph();
      if (!graph) {
        showNotice(
          isAr
            ? 'تعذر تهيئة مسار دمج الصوت'
            : 'Could not initialize Web Audio mix bus'
        );
        return;
      }

      await graph.ctx.resume().catch(() => {});

      const nativeGranted = await ensureNativeAudioPermission();
      if (!nativeGranted) {
        showNotice(
          isAr
            ? 'يرجى السماح بصلاحية الميكروفون من إعدادات التطبيق لتسجيل الكاريوكي'
            : 'Please grant Microphone permission in app settings to record Karaoke'
        );
        return;
      }

      const micStream = await acquireMicOrLineStream();
      micStreamRef.current = micStream;

      await graph.ctx.resume().catch(() => {});

      if (micFilterRef.current) {
        try { micFilterRef.current.disconnect(); } catch {}
        micFilterRef.current = null;
      }
      if (micSourceRef.current) {
        try { micSourceRef.current.disconnect(); } catch {}
        micSourceRef.current = null;
      }

      const micSource = graph.ctx.createMediaStreamSource(micStream);
      // Gentle 50Hz high-pass removes wind/handling thumps without cutting Bass/Organ warmth
      const hpf = graph.ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = 50;
      micSource.connect(hpf);
      hpf.connect(graph.micRecGain);
      micSourceRef.current = micSource;
      micFilterRef.current = hpf;

      graph.songRecGain.gain.value = effectiveSongRecGain;
      graph.micRecGain.gain.value = effectiveOrganRecGain;

      const mimeCandidates = [
        'audio/mp4;codecs=mp4a.40.2',
        'audio/mp4',
        'audio/webm;codecs=opus',
        'audio/ogg;codecs=opus',
        'audio/webm',
      ];
      const chosenMime = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
      const recorder = chosenMime
        ? new MediaRecorder(graph.recordDest.stream, { mimeType: chosenMime, audioBitsPerSecond: 128000 })
        : new MediaRecorder(graph.recordDest.stream);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        stopRecLevelMeter();
        if (micFilterRef.current) {
          try { micFilterRef.current.disconnect(); } catch {}
          micFilterRef.current = null;
        }
        if (micSourceRef.current) {
          try { micSourceRef.current.disconnect(); } catch {}
          micSourceRef.current = null;
        }
        if (micStreamRef.current) {
          micStreamRef.current.getTracks().forEach((t) => t.stop());
          micStreamRef.current = null;
        }

        const outMime = recorder.mimeType || chosenMime || 'audio/webm';
        const blob = new Blob(recordedChunksRef.current, { type: outMime });
        recordedChunksRef.current = [];

        if (blob.size > 0) {
          const ext = outMime.includes('mp4') ? 'm4a' : outMime.includes('ogg') ? 'ogg' : 'webm';
          const cleanBase = (activeTrack?.name || 'Korg_Karaoke')
            .replace(/\.[^/.]+$/, '')
            .replace(/[^a-zA-Z0-9\u0600-\u06FF_-]+/g, '_')
            .slice(0, 28);
          const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
          const filename = `${cleanBase}_Mix_${stamp}.${ext}`;
          const url = URL.createObjectURL(blob);
          const recId = `kar_rec_${Date.now()}`;
          const createdAt = Date.now();
          const durationSec = Math.max(1, recordingSecondsRef.current);

          const newItem: RecordingUiItem = {
            id: recId,
            url,
            blob,
            filename,
            mimeType: outMime,
            size: blob.size,
            durationSec,
            createdAt,
          };

          setRecordings((prev) => [newItem, ...prev].slice(0, 10));
          setActiveRecId(recId);
          setRecPlayTime(0);
          setRecPlayDuration(durationSec);

          const dbRecord: KaraokeRecordingRecord = {
            id: recId,
            filename,
            mimeType: outMime,
            size: blob.size,
            durationSec,
            blob,
            createdAt,
          };

          void saveKaraokeRecording(dbRecord).catch(() => {});
          // Auto-save straight to Android Downloads/KorgKaraoke (and silently register in browser)
          void saveRecordingToPhone(newItem, true).then((savedFolder) => {
            if (!savedFolder) {
              showNotice(
                isAr
                  ? `✅ التسجيل جاهز للاستماع والمشاركة والحفظ (${formatBytes(blob.size)})`
                  : `✅ Recording ready to play, save & share (${formatBytes(blob.size)})`
              );
            }
          });
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start(500);
      recordingSecondsRef.current = 0;
      setRecordingSeconds(0);
      setIsRecordingMix(true);
      startRecLevelMeter(graph.recAnalyser);

      if (recordingTimerRef.current !== null) {
        clearInterval(recordingTimerRef.current);
      }
      recordingTimerRef.current = window.setInterval(() => {
        recordingSecondsRef.current += 1;
        setRecordingSeconds((s) => s + 1);
      }, 1000);

      // Start playback automatically if track is loaded and paused
      const el = mediaRef.current;
      if (el && effectiveMediaUrl && el.paused) {
        await ensureMediaReadyAndPlay(el);
      }

      showNotice(
        isAr
          ? '🎙️ بدأ تسجيل الأغنية + عزف الأورج معاً بوضوح تام'
          : '🎙️ Recording Song + Keyboard Mix Live'
      );
    } catch {
      stopRecLevelMeter();
      if (micStreamRef.current) {
        micStreamRef.current.getTracks().forEach((t) => t.stop());
        micStreamRef.current = null;
      }
      showNotice(
        isAr
          ? 'يرجى السماح بالوصول إلى الميكروفون / مدخل الصوت لتسجيل عزف الأورج'
          : 'Please allow Microphone / Line-In access to record your keyboard'
      );
    }
  };

  const handleToggleRecordMix = async () => {
    if (isRecordingMix) {
      stopFullMixRecording();
    } else {
      await startFullMixRecording();
    }
  };

  useEffect(() => {
    if (!onPipStateChange) return;
    onPipStateChange({
      hasTrack: Boolean(effectiveMediaUrl),
      trackName: effectiveTrackName || '',
      isPlaying,
      isRecordingMix,
      recordingSeconds,
      currentTime,
      duration,
      vocalRemoverOn,
      isLoop,
      isVideo: effectiveIsVideo,
      videoUrl: effectiveIsVideo ? effectiveMediaUrl : null,
    });
  }, [
    onPipStateChange,
    effectiveMediaUrl,
    effectiveTrackName,
    isPlaying,
    isRecordingMix,
    recordingSeconds,
    currentTime,
    duration,
    vocalRemoverOn,
    isLoop,
  ]);

  useEffect(() => {
    if (!pipActionsRef) return;
    pipActionsRef.current = {
      togglePlayPause: () => {
        void handleTogglePlayPause();
      },
      stop: () => {
        handleStop();
      },
      toggleVocalRemover: () => {
        void handleToggleVocalRemover();
      },
      toggleRecordMix: () => {
        void handleToggleRecordMix();
      },
    };
  });

  const handleDeleteTrack = async (id: string) => {
    if (id === activeTrackId && mediaRef.current) {
      mediaRef.current.pause();
      setIsPlaying(false);
    }
    await deleteKaraokeTrack(id).catch(() => {});
    setTracks((prev) => {
      const remaining = prev.filter((t) => t.id !== id);
      if (id === activeTrackId) {
        const nextTrack = remaining[0] || null;
        setActiveTrackId(nextTrack ? nextTrack.id : null);
        setSavedActiveKaraokeTrackId(nextTrack ? nextTrack.id : null);
        setLyricsText(nextTrack ? nextTrack.lyrics : getSavedScratchLyrics());
      }
      return remaining;
    });
  };

  const handleLyricsChange = (nextText: string) => {
    setLyricsText(nextText);
    if (activeTrackId) {
      setTracks((prev) =>
        prev.map((t) => (t.id === activeTrackId ? { ...t, lyrics: nextText } : t))
      );
      if (lyricsSaveTimerRef.current !== null) {
        clearTimeout(lyricsSaveTimerRef.current);
      }
      const targetId = activeTrackId;
      lyricsSaveTimerRef.current = window.setTimeout(() => {
        void updateKaraokeTrackLyrics(targetId, nextText);
      }, 250);
    } else {
      setSavedScratchLyrics(nextText);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-3 pb-6 select-none touch-manipulation">
      {/* Top Action Bar: Title + File Picker */}
      <div className="bg-[#09090D] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_30px_rgba(0,0,0,0.85)] rounded-2xl p-3 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm sm:text-base font-black text-[#BAE6FD] flex items-center gap-2">
            <FileAudio className="w-4 h-4 text-[#38BDF8]" />
            <span>{isAr ? 'استوديو الكاريوكي وعزل الصوت (Karaoke)' : 'Karaoke Studio & Vocal Remover'}</span>
          </h2>
          <p className="text-[11px] text-slate-400 mt-0.5">
            {isAr
              ? 'تشغيل MP3, WAV, M4A, MP4 مع الحفظ التلقائي وعزل المغني (L - R)'
              : 'Play MP3, WAV, M4A, MP4 with IndexedDB persistence & live L - R Vocal Remover'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="*/*"
            onChange={handleFilesSelected}
            className="sr-only"
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isImporting}
            className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-xs sm:text-sm flex items-center gap-2 active-press"
          >
            <Upload className="w-4 h-4" />
            <span>
              {isImporting
                ? isAr
                  ? 'جاري الحفظ...'
                  : 'Saving...'
                : isAr
                ? 'اختيار أغنية / فيديو'
                : 'Choose Song / Video'}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowAltLoader((prev) => !prev)}
            className={`px-3 py-2 rounded-xl font-black text-xs sm:text-sm flex items-center gap-1.5 active-press ${
              showAltLoader
                ? 'bg-[#38BDF8]/18 ring-1 ring-[#38BDF8]/75 text-[#BAE6FD]'
                : 'bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD]'
            }`}
            title={isAr ? 'تحميل رابط أو منتقي بديل في حال قيّد النظام مدير الملفات' : 'Alternative direct URL / file input loader'}
          >
            <Link2 className="w-4 h-4 text-[#38BDF8]" />
            <span>{isAr ? 'رابط / منتقي بديل' : 'URL / Alt Load'}</span>
          </button>

          {onTogglePip && (
            <button
              type="button"
              onClick={() => {
                const nextState = !pipEnabled;
                onTogglePip();
                showNotice(
                  nextState
                    ? isAr
                      ? '📌 تم تفعيل النافذة العائمة للكاريوكي — ستظهر عند الانتقال للمسرح أو بقية الصفحات'
                      : '📌 Karaoke Floating PiP enabled — visible when switching pages'
                    : isAr
                    ? 'تم إيقاف النافذة العائمة للكاريوكي'
                    : 'Karaoke Floating PiP disabled'
                );
              }}
              title={
                isAr
                  ? 'إظهار أو إخفاء النافذة العائمة للكاريوكي عند الانتقال إلى المسرح وبقية الصفحات'
                  : 'Show or hide Floating Karaoke PiP when switching tabs'
              }
              className={`px-3 py-2 rounded-xl font-black text-xs sm:text-sm flex items-center gap-1.5 active-press ${
                pipEnabled
                  ? 'hardware-keycap-gold-active text-[#0B0D12]'
                  : 'bg-[#050507] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD]'
              }`}
            >
              <span>{isAr ? (pipEnabled ? '📌 نافذة عائمة ✓' : '📌 نافذة عائمة') : (pipEnabled ? '📌 Floating PiP ✓' : '📌 Floating PiP')}</span>
            </button>
          )}
        </div>
      </div>

      {showAltLoader && (
        <div className="bg-[#09090D] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_30px_rgba(0,0,0,0.85)] rounded-2xl p-3 sm:p-4 space-y-3">
          <form onSubmit={(e) => void handleLoadDirectUrl(e)} className="space-y-2">
            <label className="text-xs font-black text-[#BAE6FD] flex items-center gap-1.5">
              <Link2 className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>
                {isAr
                  ? 'تحميل رابط صوت أو فيديو مباشر (MP3 / M4A / WAV / MP4):'
                  : 'Load Direct Audio / Video URL (MP3 / M4A / WAV / MP4):'}
              </span>
            </label>
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
              <input
                dir="ltr"
                type="url"
                value={directUrlInput}
                onChange={(e) => setDirectUrlInput(e.target.value)}
                placeholder="https://example.com/song.mp3"
                className="flex-1 min-w-[200px] bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:ring-1 focus:ring-[#38BDF8] select-text"
              />
              <button
                type="submit"
                disabled={isLoadingUrl || !directUrlInput.trim()}
                className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-xs shrink-0 active-press disabled:opacity-45"
              >
                {isLoadingUrl
                  ? isAr
                    ? 'جاري التحميل...'
                    : 'Loading...'
                  : isAr
                  ? 'تحميل وتشغيل'
                  : 'Load & Play'}
              </button>
            </div>
          </form>

          <div className="pt-2.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
              <FolderOpen className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>
                {isAr
                  ? 'منتقي الملفات المباشر (في حال قيّد نظام أندرويد الزر الرئيسي):'
                  : 'Direct Native File Input (Fallback for Android WebView):'}
              </span>
            </span>
            <input
              type="file"
              accept="*/*"
              onChange={handleFilesSelected}
              className="text-xs text-slate-200 file:mr-2 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-[#050507] file:shadow-[inset_0_1px_0_rgba(56,189,248,0.2)] file:text-[#BAE6FD] file:font-black file:cursor-pointer"
            />
          </div>
        </div>
      )}

      {statusNotice && (
        <div className="bg-[#09090D] ring-1 ring-[#38BDF8]/45 text-[#BAE6FD] px-3 py-2 rounded-xl text-xs font-bold text-center shadow-[0_8px_22px_rgba(0,0,0,0.75)]">
          {statusNotice}
        </div>
      )}

      {/* Main Grid: Player + Vocal Remover on Left, Lyrics Notepad on Right */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-3">
        {/* Player Column */}
        <div className="lg:col-span-7 space-y-3">
          <div className="bg-[#09090D] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_30px_rgba(0,0,0,0.85)] rounded-2xl p-3 sm:p-4 space-y-3">
            {/* Hidden/Visible Media Element (Always mounted so Web Audio source stays intact) */}
            <div
              className={`rounded-xl overflow-hidden bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] ${
                effectiveIsVideo && effectiveMediaUrl ? 'block' : 'hidden'
              }`}
            >
              <video
                ref={mediaRef}
                src={effectiveMediaUrl || undefined}
                muted={false}
                playsInline
                preload="auto"
                onTimeUpdate={() => {
                  if (mediaRef.current) setCurrentTime(mediaRef.current.currentTime);
                }}
                onLoadedMetadata={() => {
                  if (mediaRef.current) {
                    mediaRef.current.muted = false;
                    mediaRef.current.defaultMuted = false;
                    if (!audioGraphRef.current) {
                      mediaRef.current.volume = Math.min(1, Math.max(0, volume));
                    }
                    setDuration(mediaRef.current.duration || 0);
                    mediaRef.current.loop = isLoop;
                    mediaRef.current.playbackRate = playbackRate;
                  }
                }}
                onEnded={() => {
                  if (!isLoop) setIsPlaying(false);
                }}
                className="w-full max-h-[260px] object-contain bg-black"
              />
            </div>

            {/* Active Track Header */}
            <div className="bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl px-3 py-2.5 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                {effectiveIsVideo ? (
                  <FileVideo className="w-5 h-5 text-[#38BDF8] shrink-0" />
                ) : (
                  <FileAudio className="w-5 h-5 text-[#38BDF8] shrink-0" />
                )}
                <div className="min-w-0">
                  <div className="text-xs sm:text-sm font-black text-white truncate">
                    {effectiveTrackName
                      ? effectiveTrackName
                      : isLoadingDb
                      ? isAr
                        ? 'جاري استرجاع الملفات المحفوظة...'
                        : 'Loading saved tracks...'
                      : isAr
                      ? 'لم يتم اختيار ملف بعد'
                      : 'No file selected'}
                  </div>
                  <div className="text-[10px] font-mono text-[#38BDF8]/80">
                    {directStreamTrack
                      ? `${directStreamTrack.isVideo ? 'VIDEO STREAM' : 'AUDIO STREAM'} · URL`
                      : activeTrack
                      ? `${activeTrack.isVideo ? 'VIDEO' : 'AUDIO'} · ${formatBytes(activeTrack.size)}`
                      : isAr
                      ? 'اضغط على "اختيار أغنية / فيديو" لإضافة MP3 / WAV / M4A / MP4'
                      : 'Tap "Choose Song / Video" to load MP3, WAV, M4A, MP4'}
                  </div>
                </div>
              </div>

              <span className="font-mono text-xs font-black text-[#BAE6FD] shrink-0">
                {formatTime(currentTime)} / {formatTime(duration)}
              </span>
            </div>

            {/* Seek Bar */}
            <div dir="ltr" className="space-y-1">
              <input
                type="range"
                min={0}
                max={duration > 0 ? duration : 100}
                step={0.1}
                value={duration > 0 ? Math.min(currentTime, duration) : 0}
                disabled={!effectiveMediaUrl}
                onChange={(e) => handleSeek(Number(e.target.value))}
                className="w-full accent-[#38BDF8] cursor-pointer h-2 bg-[#050507] rounded-lg"
              />
            </div>

            {/* Transport Controls: Play/Pause, Stop, Loop, Vocal Remover */}
            <div dir="ltr" className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <button
                type="button"
                disabled={!effectiveMediaUrl}
                onPointerDown={(e) => {
                  if (e.button === 0 && effectiveMediaUrl) {
                    e.preventDefault();
                    pointerActionRef.current = 'play';
                    void handleTogglePlayPause();
                  }
                }}
                onClick={() => {
                  if (pointerActionRef.current === 'play') {
                    pointerActionRef.current = null;
                    return;
                  }
                  if (effectiveMediaUrl) {
                    void handleTogglePlayPause();
                  }
                }}
                className={`py-2.5 px-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 active-press disabled:opacity-40 ${
                  isPlaying
                    ? 'hardware-keycap-gold-active text-[#0B0D12]'
                    : 'hardware-keycap-gold text-[#0B0D12]'
                }`}
              >
                {isPlaying ? <Pause className="w-4 h-4 fill-current" /> : <Play className="w-4 h-4 fill-current" />}
                <span>{isPlaying ? (isAr ? 'إيقاف مؤقت' : 'PAUSE') : (isAr ? 'تشغيل' : 'PLAY')}</span>
              </button>

              <button
                type="button"
                disabled={!effectiveMediaUrl}
                onPointerDown={(e) => {
                  if (e.button === 0 && effectiveMediaUrl) {
                    e.preventDefault();
                    pointerActionRef.current = 'stop';
                    handleStop();
                  }
                }}
                onClick={() => {
                  if (pointerActionRef.current === 'stop') {
                    pointerActionRef.current = null;
                    return;
                  }
                  if (effectiveMediaUrl) {
                    handleStop();
                  }
                }}
                className="py-2.5 px-3 rounded-xl crystal-ruby-jewel text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 active-press disabled:opacity-40"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>{isAr ? 'إيقاف' : 'STOP'}</span>
              </button>

              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.button === 0) {
                    e.preventDefault();
                    pointerActionRef.current = 'loop';
                    setIsLoop((prev) => !prev);
                  }
                }}
                onClick={() => {
                  if (pointerActionRef.current === 'loop') {
                    pointerActionRef.current = null;
                    return;
                  }
                  setIsLoop((prev) => !prev);
                }}
                className={`py-2.5 px-3 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 active-press ${
                  isLoop
                    ? 'bg-[#38BDF8]/18 ring-1 ring-[#38BDF8]/75 text-[#BAE6FD]'
                    : 'bg-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.14)] text-slate-300'
                }`}
              >
                <Repeat className="w-4 h-4" />
                <span>{isAr ? 'تكرار 🔁' : 'LOOP 🔁'}</span>
              </button>

              <button
                type="button"
                onPointerDown={(e) => {
                  if (e.button === 0) {
                    e.preventDefault();
                    pointerActionRef.current = 'vocal';
                    void handleToggleVocalRemover();
                  }
                }}
                onClick={() => {
                  if (pointerActionRef.current === 'vocal') {
                    pointerActionRef.current = null;
                    return;
                  }
                  void handleToggleVocalRemover();
                }}
                className={`py-2.5 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 active-press ${
                  vocalRemoverOn
                    ? 'crystal-emerald-jewel-active text-[#0B0D12]'
                    : 'bg-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.16)] text-[#BAE6FD] hover:bg-[#141418]'
                }`}
              >
                <MicOff className="w-4 h-4" />
                <span>
                  {vocalRemoverOn
                    ? isAr
                      ? 'عزل الصوت: ON'
                      : 'VOCAL CUT: ON'
                    : isAr
                    ? 'عزل المغني (L-R)'
                    : 'VOCAL CUT'}
                </span>
              </button>
            </div>

            {/* Hidden Inline Recording Player Audio Element */}
            <audio
              ref={recAudioRef}
              preload="auto"
              muted={false}
              onTimeUpdate={() => {
                if (recAudioRef.current) setRecPlayTime(recAudioRef.current.currentTime);
              }}
              onLoadedMetadata={() => {
                if (recAudioRef.current) {
                  const d = recAudioRef.current.duration;
                  if (Number.isFinite(d) && d > 0) setRecPlayDuration(d);
                }
              }}
              onEnded={() => {
                setIsRecPlaying(false);
                setRecPlayTime(0);
              }}
              className="hidden"
            />

            {/* Full Mix Recorder: Song/Video + Live Organ/Mic + Mix Balance + Instant Playback & Save/Share */}
            <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.88)] rounded-xl p-3 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => void handleToggleRecordMix()}
                  className={`flex-1 min-w-[210px] py-2.5 px-3.5 rounded-xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 active-press ${
                    isRecordingMix
                      ? 'crystal-ruby-jewel-active text-white animate-pulse'
                      : 'bg-[#0B0B0E] hover:bg-[#141418] shadow-[inset_0_1px_0_rgba(244,63,94,0.22)] text-rose-200'
                  }`}
                >
                  {isRecordingMix ? (
                    <>
                      <Square className="w-3.5 h-3.5 fill-current" />
                      <span>
                        {isAr
                          ? `إيقاف وحفظ (${formatTime(recordingSeconds)})`
                          : `Stop & Save (${formatTime(recordingSeconds)})`}
                      </span>
                    </>
                  ) : (
                    <>
                      <Mic className="w-4 h-4 text-rose-400" />
                      <span>
                        {isAr
                          ? '🔴 تسجيل الأغنية + عزفي معاً (Record Full Mix)'
                          : '🔴 Record Full Mix (Song + Organ)'}
                      </span>
                    </>
                  )}
                </button>
              </div>

              {/* Live Signal Meter while Recording */}
              {isRecordingMix && (
                <div className="bg-[#0B0B0E] ring-1 ring-rose-500/45 rounded-xl px-3 py-2 space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="font-bold text-rose-300 flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
                      <span>
                        {isAr
                          ? 'جاري دمج الأغنية + صوت الأورج من الميكروفون / الكابل...'
                          : 'Mixing Track + Organ Mic/Line-In Live...'}
                      </span>
                    </span>
                    <span className="font-mono font-black text-[#BAE6FD]">{recInputLevel}%</span>
                  </div>
                  <div dir="ltr" className="w-full h-1.5 rounded-full bg-[#050507] overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-emerald-400 via-[#38BDF8] to-rose-500 transition-all duration-75"
                      style={{ width: `${Math.max(4, recInputLevel)}%` }}
                    />
                  </div>
                </div>
              )}

              {/* Instant Recording Playback, Save to Phone Downloads & Native Share (WhatsApp) */}
              {activeRecording && !isRecordingMix && (
                <div className="bg-[#0B0B0E] ring-1 ring-emerald-400/45 rounded-xl p-2.5 space-y-2 shadow-[0_8px_22px_rgba(0,0,0,0.75)]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 text-[11px] font-black text-emerald-300 truncate">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-400" />
                        <span className="truncate">{activeRecording.filename}</span>
                      </div>
                      <div className="text-[10px] font-mono text-slate-400 flex flex-wrap items-center gap-1.5 mt-0.5">
                        <span>{formatBytes(activeRecording.size)}</span>
                        <span>•</span>
                        <span>
                          {formatTime(recPlayTime)} / {formatTime(recPlayDuration || activeRecording.durationSec)}
                        </span>
                        {activeRecording.savedFolder && (
                          <>
                            <span>•</span>
                            <span className="text-emerald-400 font-bold">{activeRecording.savedFolder}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleDeleteRecording(activeRecording)}
                      title={isAr ? 'حذف التسجيل' : 'Delete recording'}
                      className="p-1.5 rounded-lg bg-[#050507] shadow-[inset_0_1px_0_rgba(244,63,94,0.18)] text-rose-300 hover:bg-rose-950/60 shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Playback Seek Bar */}
                  <input
                    dir="ltr"
                    type="range"
                    min={0}
                    max={Math.max(1, recPlayDuration || activeRecording.durationSec || 1)}
                    step={0.1}
                    value={Math.min(recPlayTime, Math.max(1, recPlayDuration || activeRecording.durationSec || 1))}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (recAudioRef.current) {
                        recAudioRef.current.currentTime = val;
                        setRecPlayTime(val);
                      }
                    }}
                    className="w-full accent-emerald-400 h-1.5 bg-[#050507] rounded-lg cursor-pointer"
                  />

                  {/* Instant Listen + Save to Downloads + Share WhatsApp Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => void handleToggleRecPlayback(activeRecording)}
                      className={`py-2 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 active-press ${
                        isRecPlaying
                          ? 'crystal-emerald-jewel-active text-[#0B0D12]'
                          : 'hardware-keycap-gold text-[#0B0D12]'
                      }`}
                    >
                      {isRecPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current" />
                      )}
                      <span>
                        {isRecPlaying
                          ? isAr
                            ? 'إيقاف الاستماع'
                            : 'Pause Mix'
                          : isAr
                          ? '▶ استماع للتسجيل'
                          : '▶ Play Mix'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void saveRecordingToPhone(activeRecording, false)}
                      className="py-2 px-3 rounded-xl bg-[#0B121E] hover:bg-[#111C2E] shadow-[inset_0_1px_0_rgba(56,189,248,0.22)] text-[#BAE6FD] font-black text-xs flex items-center justify-center gap-1.5 active-press"
                    >
                      <Download className="w-3.5 h-3.5 text-[#38BDF8]" />
                      <span>{isAr ? 'حفظ في الهاتف' : 'Save to Phone'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void shareRecording(activeRecording)}
                      className="py-2 px-3 rounded-xl bg-[#052E16] hover:bg-[#064E3B] shadow-[inset_0_1px_0_rgba(52,211,153,0.24)] text-emerald-200 font-black text-xs flex items-center justify-center gap-1.5 active-press"
                    >
                      <Share2 className="w-3.5 h-3.5 text-emerald-300" />
                      <span>{isAr ? 'مشاركة (واتساب)' : 'Share (WhatsApp)'}</span>
                    </button>
                  </div>

                  {/* Recent Takes Switcher if more than 1 recording exists */}
                  {recordings.length > 1 && (
                    <div className="flex flex-wrap gap-1 pt-2">
                      {recordings.slice(0, 5).map((r, idx) => (
                        <button
                          key={r.id}
                          type="button"
                          onClick={() => {
                            if (recAudioRef.current && !recAudioRef.current.paused) {
                              recAudioRef.current.pause();
                              setIsRecPlaying(false);
                            }
                            setActiveRecId(r.id);
                            setRecPlayTime(0);
                            setRecPlayDuration(r.durationSec || 0);
                          }}
                          className={`px-2 py-1 rounded-lg text-[10px] font-mono font-bold ${
                            r.id === activeRecording.id
                              ? 'bg-emerald-500/20 ring-1 ring-emerald-400/75 text-emerald-200'
                              : 'bg-[#050507] text-slate-400'
                          }`}
                        >
                          #{idx + 1} · {formatTime(r.durationSec)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {/* Mix Balance Control (Song Level vs Organ/Mic Level) */}
              <div className="space-y-1.5 pt-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-bold text-slate-200 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>{isAr ? 'موازنة التسجيل (الأغنية ⇄ الأورج):' : 'Mix Balance (Song ⇄ Organ):'}</span>
                  </span>
                  <span className="font-mono font-black text-[#BAE6FD]">
                    {isAr
                      ? `أغنية ${Math.round(songRecWeight * 100)}% · أورج ${Math.round(organRecWeight * 100)}%`
                      : `Song ${Math.round(songRecWeight * 100)}% · Organ ${Math.round(organRecWeight * 100)}%`}
                  </span>
                </div>
                <input
                  dir="ltr"
                  type="range"
                  min={0}
                  max={100}
                  step={5}
                  value={mixBalance}
                  onChange={(e) => setMixBalance(Number(e.target.value))}
                  className="w-full accent-[#38BDF8] h-1.5 bg-[#0B0B0E] rounded-lg cursor-pointer"
                />
                <div dir="ltr" className="flex items-center justify-between text-[10px] font-mono text-slate-400">
                  <span>{isAr ? 'الأغنية أوضح' : 'More Song'}</span>
                  <button
                    type="button"
                    onClick={() => setMixBalance(50)}
                    className="text-[#38BDF8] hover:underline font-bold"
                  >
                    {isAr ? 'توازن 50/50' : 'Center 50/50'}
                  </button>
                  <span>{isAr ? 'الأورج أوضح' : 'More Organ'}</span>
                </div>
              </div>
            </div>

            {/* Speed (0.75x - 1.25x) & Volume */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
              <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-xl p-2.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-200 flex items-center gap-1.5">
                    <Gauge className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>{isAr ? 'سرعة التشغيل:' : 'Speed:'}</span>
                  </span>
                  <span className="font-mono font-black text-[#BAE6FD]">{playbackRate.toFixed(2)}x</span>
                </div>
                <input
                  dir="ltr"
                  type="range"
                  min={0.75}
                  max={1.25}
                  step={0.05}
                  value={playbackRate}
                  onChange={(e) => setPlaybackRate(Number(e.target.value))}
                  className="w-full accent-[#38BDF8] h-1.5 bg-[#0B0B0E] rounded-lg cursor-pointer"
                />
                <div dir="ltr" className="grid grid-cols-5 gap-1">
                  {SPEED_PRESETS.map((sp) => (
                    <button
                      key={sp}
                      type="button"
                      onClick={() => setPlaybackRate(sp)}
                      className={`py-1 rounded font-mono text-[10px] font-black active-press ${
                        Math.abs(playbackRate - sp) < 0.01
                          ? 'bg-[#38BDF8] text-[#0B0D12] shadow-[0_0_8px_rgba(56,189,248,0.4)]'
                          : 'bg-[#0B0B0E] text-slate-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]'
                      }`}
                    >
                      {sp}x
                    </button>
                  ))}
                </div>
              </div>

              <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.85)] rounded-xl p-2.5 space-y-2 flex flex-col justify-between">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-200 flex items-center gap-1.5">
                    {volume === 0 ? (
                      <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                    ) : (
                      <Volume2 className="w-3.5 h-3.5 text-[#38BDF8]" />
                    )}
                    <span>{isAr ? 'مستوى الصوت:' : 'Volume:'}</span>
                  </span>
                  <span className="font-mono font-black text-[#BAE6FD]">{Math.round(volume * 100)}%</span>
                </div>
                <input
                  dir="ltr"
                  type="range"
                  min={0}
                  max={1}
                  step={0.01}
                  value={Math.min(1, Math.max(0, volume))}
                  onChange={(e) => setVolume(Math.min(1, Math.max(0, Number(e.target.value))))}
                  className="w-full accent-[#38BDF8] h-1.5 bg-[#0B0B0E] rounded-lg cursor-pointer"
                />
                <div className="text-[10px] text-slate-400">
                  {vocalRemoverOn
                    ? isAr
                      ? 'وضع عزل المغني مفعل عبر عكس الطور (L - R) بدون ميكروفون'
                      : 'Live L - R phase inversion active (no microphone needed)'
                    : isAr
                    ? 'صوت ستيريو كامل'
                    : 'Full stereo playback'}
                </div>
              </div>
            </div>
          </div>

          {/* Saved IndexedDB Library */}
          <div className="bg-[#09090D] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_30px_rgba(0,0,0,0.85)] rounded-2xl p-3 space-y-2">
            <div className="flex items-center justify-between text-xs pb-1.5">
              <span className="font-black text-[#BAE6FD]">
                {isAr ? `الملفات المحفوظة (${tracks.length})` : `Saved Media Library (${tracks.length})`}
              </span>
              <span className="text-[10px] text-slate-400">IndexedDB</span>
            </div>

            {tracks.length === 0 ? (
              <div className="py-5 text-center text-xs text-slate-500">
                {isAr
                  ? 'لا توجد أغاني محفوظة بعد. اضغط على زر اختيار أغنية / فيديو أعلاه.'
                  : 'No tracks saved yet. Tap Choose Song / Video above.'}
              </div>
            ) : (
              <div className="space-y-1.5 max-h-52 overflow-y-auto">
                {tracks.map((tr) => {
                  const selected = tr.id === activeTrackId;
                  return (
                    <div
                      key={tr.id}
                      className={`flex items-center justify-between gap-2 p-2 rounded-xl ${
                        selected
                          ? 'bg-[#38BDF8]/15 ring-1 ring-[#38BDF8]/75 text-white'
                          : 'bg-[#050507] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] text-slate-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setDirectStreamTrack(null);
                          setActiveTrackId(tr.id);
                        }}
                        className="flex-1 flex items-center gap-2 min-w-0 text-start"
                      >
                        {tr.isVideo ? (
                          <FileVideo className="w-4 h-4 text-[#38BDF8] shrink-0" />
                        ) : (
                          <FileAudio className="w-4 h-4 text-[#38BDF8] shrink-0" />
                        )}
                        <span className="text-xs font-bold truncate">{tr.name}</span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          {formatBytes(tr.size)}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDeleteTrack(tr.id)}
                        title={isAr ? 'حذف الملف' : 'Delete track'}
                        className="p-1.5 rounded-lg bg-[#1A0D10] shadow-[inset_0_1px_0_rgba(244,63,94,0.18)] text-rose-300 hover:bg-rose-950/60 shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Lyrics Notepad Column */}
        <div className="lg:col-span-5">
          <div className="bg-[#09090D] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_12px_30px_rgba(0,0,0,0.85)] rounded-2xl p-3 sm:p-4 h-full flex flex-col space-y-2.5">
            <div className="flex items-center justify-between gap-2 pb-1.5">
              <span className="text-xs sm:text-sm font-black text-[#BAE6FD] flex items-center gap-1.5">
                <FileText className="w-4 h-4 text-[#38BDF8]" />
                <span>{isAr ? 'مفكرة كلمات الأغنية' : 'Song Lyrics Notepad'}</span>
              </span>

              <div dir="ltr" className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setLyricsFontSize((s) => Math.max(12, s - 2))}
                  className="p-1 rounded bg-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] active-press"
                  title={isAr ? 'تصغير الخط' : 'Smaller text'}
                >
                  <Minus className="w-3 h-3" />
                </button>
                <span className="text-[10px] font-mono text-slate-300 px-1">{lyricsFontSize}px</span>
                <button
                  type="button"
                  onClick={() => setLyricsFontSize((s) => Math.min(28, s + 2))}
                  className="p-1 rounded bg-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] active-press"
                  title={isAr ? 'تكبير الخط' : 'Larger text'}
                >
                  <Plus className="w-3 h-3" />
                </button>
              </div>
            </div>

            <textarea
              value={lyricsText}
              onChange={(e) => handleLyricsChange(e.target.value)}
              style={{ fontSize: `${lyricsFontSize}px` }}
              placeholder={
                isAr
                  ? 'اكتب أو الصق كلمات الأغنية هنا... تُحفظ تلقائياً لكل أغنية.'
                  : 'Type or paste song lyrics here... Auto-saved per track.'
              }
              className="flex-1 min-h-[260px] lg:min-h-[420px] w-full bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.88)] rounded-xl p-3 text-white font-semibold leading-relaxed resize-y focus:outline-none focus:ring-1 focus:ring-[#38BDF8] select-text"
            />
          </div>
        </div>
      </div>
    </div>
  );
};
