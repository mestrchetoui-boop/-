/**
 * KORG Oriental Commander (متحكم كورج الشرقي)
 * Professional Web MIDI Controller for Korg Arranger & Synthesizer Workstations
 */

import React, { useState, useEffect } from 'react';
import { Header } from './components/Header';
import { KorgStageView } from './components/KorgStageView';
import { TashreeqSection } from './components/TashreeqSection';
import { PitchPageSection } from './components/PitchPageSection';
import { KaraokePageSection } from './components/KaraokePageSection';
import { AutoBassPageSection } from './components/AutoBassPageSection';
import { BreathPageSection } from './components/BreathPageSection';
import { MidiSettingsSection } from './components/MidiSettingsSection';
import { PaManagerSection } from './components/PaManagerSection';
import { EffectsMixerSection } from './components/EffectsMixerSection';
import { OfflineIndicator } from './components/OfflineIndicator';
import { ProActivationModal } from './components/ProActivationModal';
import { DeveloperKeygenModal } from './components/DeveloperKeygenModal';
import { AiAssistantModal } from './components/AiAssistantModal';
import { AiVoiceCopilotModal, ProactiveGuideSeed } from './components/AiVoiceCopilotModal';
import { AiCopilotPageSection } from './components/AiCopilotPageSection';
import { DraggableFloatingAiMicButton } from './components/DraggableFloatingAiMicButton';
import { ProactiveMidiSentinelBanner } from './components/ProactiveMidiSentinelBanner';
import { UiCustomizationDrawer } from './components/UiCustomizationDrawer';
import { AutoUpdateModal } from './components/AutoUpdateModal';
import { ErrorBoundary } from './components/ErrorBoundary';
import { appAutoUpdater, AutoUpdateState } from './services/pwaUpdater';
import {
  UiCustomizationSettings,
  UI_THEME_PRESETS,
  loadUiSettings,
  saveUiSettings,
} from './data/uiThemes';

import { NoteName, NoteTuning, KorgModelProfile, MidiChannelSettings } from './types';
import { NOTE_NAMES, NOTE_ARABIC_NAMES, KORG_MODELS } from './data/korgPresets';
import { midiEngine } from './services/midiEngine';
import { bleMidiService } from './services/bleMidiService';
import { audioEngine } from './services/audioEngine';
import { isProActivated } from './services/licenseService';
import {
  rebuildSmartVoiceIndex,
  runAutoScanAndPreIndexOnConnect,
} from './services/smartVoiceIndex';
import { midiSentinelService, SentinelAlert } from './services/midiSentinelService';
import { KeyboardEngineMode, KEYBOARD_MODE_STORAGE_KEY } from './services/korgExtraMidi';
import {
  YamahaModelId,
  YAMAHA_MODEL_STORAGE_KEY,
  getYamahaModelSpec,
} from './services/yamahaMidi';
import {
  SmartModelId,
  applySmartModelConfiguration,
  getSmartModelSetupGuide,
  getSmartModelSpec,
  loadSavedSmartModelId,
  sendSmartScaleTuning,
} from './services/protocolRouter';
import {
  ShieldAlert,
  Cpu,
  X,
  HelpCircle,
  Usb,
  Bluetooth,
  Pin,
  Minus,
  Plus,
  Maximize2,
  Minimize2,
  GripHorizontal,
  Sliders,
  MoveHorizontal,
  Mic,
  Activity,
  Wind,
  Sparkles,
  FolderCog,
  Settings,
  Bot,
} from 'lucide-react';
import {
  FloatingPipWindow,
  KaraokePipActions,
  KaraokePipStatus,
} from './components/FloatingPipWindow';
import { autoBassEngine, AutoBassState } from './services/autoBassEngine';
import { tapticSoundEngine } from './services/tapticSoundEngine';

type AppTabId =
  | 'stage'
  | 'tashreeq'
  | 'pitch'
  | 'karaoke'
  | 'bass'
  | 'breath'
  | 'effects'
  | 'pa_manager'
  | 'settings'
  | 'ai_copilot';

export default function App() {
  const [lang, setLang] = useState<'ar' | 'en'>(() => {
    try {
      const saved = localStorage.getItem('korg_lang');
      return saved === 'ar' ? 'ar' : 'en';
    } catch {
      return 'en';
    }
  });

  const [activeTab, setActiveTab] = useState<'stage' | 'tashreeq' | 'pitch' | 'karaoke' | 'bass' | 'breath' | 'effects' | 'pa_manager' | 'settings' | 'ai_copilot'>(() => {
    const validTabs = new Set(['stage', 'tashreeq', 'pitch', 'karaoke', 'bass', 'breath', 'effects', 'pa_manager', 'settings', 'ai_copilot']);
    try {
      const fromSession = sessionStorage.getItem('korg_active_tab');
      if (fromSession && validTabs.has(fromSession)) {
        return fromSession as 'stage' | 'tashreeq' | 'pitch' | 'karaoke' | 'bass' | 'breath' | 'effects' | 'pa_manager' | 'settings';
      }
    } catch {}
    try {
      const saved = localStorage.getItem('korg_active_tab');
      if (saved && validTabs.has(saved)) {
        return saved as 'stage' | 'tashreeq' | 'pitch' | 'karaoke' | 'bass' | 'breath' | 'effects' | 'pa_manager' | 'settings';
      }
    } catch {}
    return 'stage';
  });

  const [currentModel, setCurrentModel] = useState<KorgModelProfile>(() => {
    const pa600Default = KORG_MODELS.find(m => m.id === 'pa600') || KORG_MODELS[3];
    try {
      const savedId = localStorage.getItem('korg_selected_model_id');
      return (savedId && KORG_MODELS.find(m => m.id === savedId)) || pa600Default;
    } catch {
      return pa600Default;
    }
  });

  const [channels, setChannels] = useState<MidiChannelSettings>(() => midiEngine.getChannels());
  const [restoreRevision, setRestoreRevision] = useState<number>(0);

  const [isPro, setIsPro] = useState<boolean>(() => isProActivated());
  const [proModal, setProModal] = useState<{ open: boolean; feature?: string }>({ open: false });
  const [devModalOpen, setDevModalOpen] = useState<boolean>(false);
  const devTapTimestampsRef = React.useRef<number[]>([]);

  const [isMidiConnected, setIsMidiConnected] = useState<boolean>(false);
  const [selectedOutputName, setSelectedOutputName] = useState<string>('KORG Workstation');
  const [panicToast, setPanicToast] = useState<boolean>(false);
  const [isUiDrawerOpen, setIsUiDrawerOpen] = useState<boolean>(false);
  const [uiSettings, setUiSettings] = useState<UiCustomizationSettings>(() => loadUiSettings());
  const [autoUpdateState, setAutoUpdateState] = useState<AutoUpdateState>(() =>
    appAutoUpdater.getState()
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const wakeLockRef = React.useRef<{ release: () => Promise<void> } | null>(null);
  const [activeBrand, setActiveBrand] = useState<'korg' | 'yamaha'>(() => {
    try {
      const saved = localStorage.getItem('korg_active_brand');
      return saved === 'yamaha' ? 'yamaha' : 'korg';
    } catch {
      return 'korg';
    }
  });
  const [keyboardMode, setKeyboardMode] = useState<KeyboardEngineMode>(() => {
    try {
      const saved = localStorage.getItem(KEYBOARD_MODE_STORAGE_KEY);
      return saved === 'kronos' ? 'kronos' : 'pa_series';
    } catch {
      return 'pa_series';
    }
  });
  const [yamahaModel, setYamahaModel] = useState<YamahaModelId>(() => {
    try {
      const saved = localStorage.getItem(YAMAHA_MODEL_STORAGE_KEY);
      if (saved === 'psr_a5000' || saved === 'genos' || saved === 'psr_sx' || saved === 'psr_or700_a3000') {
        return saved;
      }
    } catch {}
    return 'psr_a5000';
  });
  const [smartModelId, setSmartModelId] = useState<SmartModelId>(() => loadSavedSmartModelId());
  const [isConnectionGuideOpen, setIsConnectionGuideOpen] = useState<boolean>(false);
  const [isAiAssistantOpen, setIsAiAssistantOpen] = useState<boolean>(false);
  const [isVoiceCopilotOpen, setIsVoiceCopilotOpen] = useState<boolean>(false);
  const [sentinelAlert, setSentinelAlert] = useState<SentinelAlert | null>(null);
  const [copilotSeed, setCopilotSeed] = useState<ProactiveGuideSeed | null>(null);
  const [protocolNotice, setProtocolNotice] = useState<string | null>(null);

  // Smart Floating PiP Window State (Opt-in, Dismiss on X, Minimize to small edge icon)
  const [bassState, setBassState] = useState<AutoBassState>(() => autoBassEngine.getState());
  const [karaokeMounted, setKaraokeMounted] = useState<boolean>(() => activeTab === 'karaoke');
  const [karaokeStatus, setKaraokeStatus] = useState<KaraokePipStatus>({
    hasTrack: false,
    trackName: '',
    isPlaying: false,
    isRecordingMix: false,
    recordingSeconds: 0,
    currentTime: 0,
    duration: 0,
    vocalRemoverOn: false,
    isLoop: false,
  });
  const karaokeActionsRef = React.useRef<KaraokePipActions | null>(null);

  const [bassPipEnabled, setBassPipEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('korg_bass_pip_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [karaokePipEnabled, setKaraokePipEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('korg_karaoke_pip_enabled') === 'true';
    } catch {
      return false;
    }
  });
  const [bassPipDismissed, setBassPipDismissed] = useState<boolean>(false);
  const [karaokePipDismissed, setKaraokePipDismissed] = useState<boolean>(false);
  const [bassDismissedRestorable, setBassDismissedRestorable] = useState<boolean>(false);
  const [karaokeDismissedRestorable, setKaraokeDismissedRestorable] = useState<boolean>(false);
  const [isPipMinimized, setIsPipMinimized] = useState<boolean>(false);

  const [tapticEnabled, setTapticEnabled] = useState<boolean>(() => tapticSoundEngine.isEnabled());
  const [midiPulseActive, setMidiPulseActive] = useState<boolean>(false);
  const [midiPulseDir, setMidiPulseDir] = useState<'tx' | 'rx'>('tx');
  const midiPulseTimerRef = React.useRef<number | null>(null);

  // Manual Float Toggle State for non-stage tabs (Default is fullscreen view)
  const [isTabFloating, setIsTabFloating] = useState<boolean>(false);
  const [tabWinSize, setTabWinSize] = useState<{ width: number; height: number }>(() => {
    if (typeof window === 'undefined') return { width: 760, height: 540 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = vw >= 768 ? Math.min(860, vw - 48) : Math.max(300, vw - 16);
    const height = Math.min(Math.max(320, Math.round(vh * 0.74)), Math.max(260, vh - 126));
    return { width, height };
  });
  const [tabWinPos, setTabWinPos] = useState<{ x: number; y: number }>(() => {
    if (typeof window === 'undefined') return { x: 24, y: 112 };
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const width = vw >= 768 ? Math.min(860, vw - 48) : Math.max(300, vw - 16);
    const height = Math.min(Math.max(320, Math.round(vh * 0.74)), Math.max(260, vh - 126));
    return {
      x: Math.max(8, Math.round((vw - width) / 2)),
      y: Math.max(8, Math.min(114, vh - height - 12)),
    };
  });
  const [isTabWinMinimized, setIsTabWinMinimized] = useState<boolean>(false);
  const [isTabWinMaximized, setIsTabWinMaximized] = useState<boolean>(false);
  const tabWinRef = React.useRef<HTMLDivElement | null>(null);
  const tabWinBodyRef = React.useRef<HTMLDivElement | null>(null);
  const tabWinScaleRef = React.useRef<HTMLDivElement | null>(null);
  const tabWinPosRef = React.useRef(tabWinPos);
  tabWinPosRef.current = tabWinPos;
  const tabWinSizeRef = React.useRef(tabWinSize);
  tabWinSizeRef.current = tabWinSize;
  const tabWinDragRef = React.useRef<{
    pointerId: number;
    startPosX: number;
    startPosY: number;
    startClientX: number;
    startClientY: number;
    active: boolean;
    lastX: number;
    lastY: number;
  } | null>(null);
  const tabWinSuppressClickRef = React.useRef<boolean>(false);
  const tabWinResizeRef = React.useRef<{
    pointerId: number;
    edge: string;
    startX: number;
    startY: number;
    startW: number;
    startH: number;
    startPosX: number;
    startPosY: number;
    lastW: number;
    lastH: number;
    lastPosX: number;
    lastPosY: number;
  } | null>(null);

  // Always start in Equal Temperament (0 cents) on open without sending any SysEx automatically
  const [tunings, setTunings] = useState<Record<NoteName, NoteTuning>>(() => {
    const initial: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
    NOTE_NAMES.forEach(note => {
      initial[note] = {
        note,
        nameAr: NOTE_ARABIC_NAMES[note].ar,
        nameEn: note,
        isQuarterTone: false,
        cents: 0,
      };
    });
    return initial;
  });

  // Persist user settings automatically (keep structural layout LTR across all languages)
  useEffect(() => {
    document.documentElement.dir = 'ltr';
    document.documentElement.lang = lang;
    try { localStorage.setItem('korg_lang', lang); } catch {}
  }, [lang]);

  useEffect(() => {
    const persistTab = () => {
      try { sessionStorage.setItem('korg_active_tab', activeTab); } catch {}
      try { localStorage.setItem('korg_active_tab', activeTab); } catch {}
    };
    persistTab();
    const handleBackgroundFlush = () => {
      if (document.visibilityState === 'hidden') {
        persistTab();
      }
    };
    document.addEventListener('visibilitychange', handleBackgroundFlush);
    window.addEventListener('pagehide', persistTab);
    return () => {
      document.removeEventListener('visibilitychange', handleBackgroundFlush);
      window.removeEventListener('pagehide', persistTab);
    };
  }, [activeTab]);

  useEffect(() => {
    try { localStorage.setItem('korg_selected_model_id', currentModel.id); } catch {}
  }, [currentModel]);

  useEffect(() => {
    try { localStorage.setItem('korg_active_tunings', JSON.stringify(tunings)); } catch {}
  }, [tunings]);

  useEffect(() => {
    saveUiSettings(uiSettings);
    document.documentElement.style.setProperty('--ui-brightness', `${uiSettings.brightness}%`);
    document.documentElement.style.setProperty('--app-text-color', uiSettings.appTextColor || '#F8FAFC');
    document.documentElement.dataset.customAppText = uiSettings.customAppTextActive ? 'true' : 'false';
  }, [uiSettings]);

  useEffect(() => {
    return appAutoUpdater.subscribe(setAutoUpdateState);
  }, []);

  useEffect(() => {
    try { localStorage.setItem('korg_active_brand', activeBrand); } catch {}
  }, [activeBrand]);

  useEffect(() => {
    try { localStorage.setItem(KEYBOARD_MODE_STORAGE_KEY, keyboardMode); } catch {}
  }, [keyboardMode]);

  useEffect(() => {
    try { localStorage.setItem(YAMAHA_MODEL_STORAGE_KEY, yamahaModel); } catch {}
  }, [yamahaModel]);

  useEffect(() => {
    const inKaraoke = activeTab === 'karaoke';
    if (inKaraoke) {
      setKaraokeMounted(true);
    }
    if (activeTab !== 'stage') {
      setIsTabWinMinimized(false);
    }
    // Pure MIDI / Zero Audio Interference: disable all internal Web Audio outside Karaoke
    audioEngine.setInternalAudioAllowed(inKaraoke);
    tapticSoundEngine.setPureMidiZeroAudio(!inKaraoke);
    if (!inKaraoke) {
      audioEngine.shutdownAudioContext();
    }
  }, [activeTab]);

  useEffect(() => {
    const validTabs = new Set<AppTabId>([
      'stage',
      'tashreeq',
      'pitch',
      'karaoke',
      'bass',
      'breath',
      'effects',
      'pa_manager',
      'settings',
    ]);
    const handleNavigateTab = (ev: Event) => {
      const detail = (ev as CustomEvent<{ tab?: AppTabId }>).detail;
      if (detail?.tab && validTabs.has(detail.tab)) {
        setActiveTab(detail.tab);
      }
    };
    window.addEventListener('korg-app-navigate-tab', handleNavigateTab as EventListener);
    return () => window.removeEventListener('korg-app-navigate-tab', handleNavigateTab as EventListener);
  }, []);

  // Silent Self-Healing Watchdog & Recorder Command Bridge (Zero UI Clutter / Zero Channel Changes)
  useEffect(() => {
    const runSilentHealthSweep = () => {
      try {
        const inKaraoke = activeTab === 'karaoke';
        if (!inKaraoke) {
          audioEngine.setInternalAudioAllowed(false);
          tapticSoundEngine.setPureMidiZeroAudio(true);
          audioEngine.shutdownAudioContext();
        }
        rebuildSmartVoiceIndex();
      } catch {}
    };

    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      try {
        // Prevent non-fatal async rejections (e.g. offline fetch or BLE transient timeout) from crashing UI
        event.preventDefault();
      } catch {}
    };

    const handleWindowError = (event: ErrorEvent) => {
      try {
        if (event.message && /ResizeObserver|Script error|WebSocket/i.test(event.message)) {
          event.preventDefault();
        }
      } catch {}
    };

    const handleRecorderCommand = (ev: Event) => {
      try {
        const detail = (ev as CustomEvent<{ action?: 'start_rec' | 'stop_rec' }>).detail;
        if (detail?.action && karaokeActionsRef.current) {
          const isRecNow = karaokeStatus.isRecordingMix;
          if ((detail.action === 'start_rec' && !isRecNow) || (detail.action === 'stop_rec' && isRecNow)) {
            karaokeActionsRef.current.toggleRecordMix();
          }
        }
      } catch {}
    };

    const handleVisibilitySweep = () => {
      if (document.visibilityState === 'visible') {
        runSilentHealthSweep();
        try {
          midiEngine.refreshNativeMidiIn();
        } catch {}
      }
    };

    const intervalId = window.setInterval(runSilentHealthSweep, 15000);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    window.addEventListener('error', handleWindowError);
    window.addEventListener('korg-ai-recorder-command', handleRecorderCommand as EventListener);
    document.addEventListener('visibilitychange', handleVisibilitySweep);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
      window.removeEventListener('error', handleWindowError);
      window.removeEventListener('korg-ai-recorder-command', handleRecorderCommand as EventListener);
      document.removeEventListener('visibilitychange', handleVisibilitySweep);
    };
  }, [activeTab, karaokeStatus.isRecordingMix]);

  // Keep floating tab window within viewport bounds on orientation/window resize
  useEffect(() => {
    const clampToViewport = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setTabWinSize((prev) => ({
        width: Math.max(150, Math.min(prev.width, vw - 12)),
        height: Math.max(110, Math.min(prev.height, vh - 16)),
      }));
      setTabWinPos((prev) => ({
        x: Math.max(-80, Math.min(prev.x, Math.max(4, vw - 80))),
        y: Math.max(4, Math.min(prev.y, Math.max(4, vh - 48))),
      }));
    };
    window.addEventListener('resize', clampToViewport);
    return () => window.removeEventListener('resize', clampToViewport);
  }, []);

  useEffect(() => {
    return autoBassEngine.subscribe(setBassState);
  }, []);

  useEffect(() => {
    midiSentinelService.startMonitoring();
    const unsubSentinel = midiSentinelService.subscribe(setSentinelAlert);
    return () => {
      unsubSentinel();
    };
  }, []);

  useEffect(() => {
    try { localStorage.setItem('korg_bass_pip_enabled', String(bassPipEnabled)); } catch {}
  }, [bassPipEnabled]);

  useEffect(() => {
    try { localStorage.setItem('korg_karaoke_pip_enabled', String(karaokePipEnabled)); } catch {}
  }, [karaokePipEnabled]);

  // Global iPhone Taptic UI click feedback (excludes live musical piano/scale keys & sliders via [data-no-taptic="true"])
  useEffect(() => {
    const unsubTaptic = tapticSoundEngine.subscribe(setTapticEnabled);
    const onGlobalPointerDown = (e: PointerEvent) => {
      if (!tapticSoundEngine.isEnabled()) return;
      const target = e.target;
      if (!(target instanceof Element)) return;
      if (target.closest('[data-no-taptic="true"]')) return;
      if (
        target.closest(
          'input[type="range"], input[type="text"], input[type="number"], input[type="url"], input[type="password"], input[type="color"], textarea'
        )
      ) {
        return;
      }
      if (
        target.closest(
          'button:not(:disabled), [role="button"]:not([aria-disabled="true"]), select, a[href], summary, input[type="checkbox"], input[type="radio"]'
        )
      ) {
        tapticSoundEngine.playClick();
      }
    };
    window.addEventListener('pointerdown', onGlobalPointerDown, { capture: true, passive: true });
    return () => {
      unsubTaptic();
      window.removeEventListener('pointerdown', onGlobalPointerDown, { capture: true });
    };
  }, []);

  // Live Header MIDI Activity Pulse LED (flashes Ice Cyan on TX, Emerald on RX)
  useEffect(() => {
    const unsubActivity = midiEngine.subscribeActivity((dir) => {
      setMidiPulseDir(dir);
      setMidiPulseActive(true);
      if (midiPulseTimerRef.current !== null) {
        window.clearTimeout(midiPulseTimerRef.current);
      }
      midiPulseTimerRef.current = window.setTimeout(() => {
        midiPulseTimerRef.current = null;
        setMidiPulseActive(false);
      }, 135);
    });
    return () => {
      unsubActivity();
      if (midiPulseTimerRef.current !== null) {
        window.clearTimeout(midiPulseTimerRef.current);
        midiPulseTimerRef.current = null;
      }
    };
  }, []);

  // Sync browser Fullscreen state
  useEffect(() => {
    const syncFullscreen = () => {
      const doc = document as Document & { webkitFullscreenElement?: Element | null };
      setIsFullscreen(Boolean(document.fullscreenElement || doc.webkitFullscreenElement));
    };
    document.addEventListener('fullscreenchange', syncFullscreen);
    document.addEventListener('webkitfullscreenchange', syncFullscreen);
    syncFullscreen();
    return () => {
      document.removeEventListener('fullscreenchange', syncFullscreen);
      document.removeEventListener('webkitfullscreenchange', syncFullscreen);
    };
  }, []);

  // Keep screen awake during Stage performance or Fullscreen fixation
  useEffect(() => {
    let active = true;
    const requestWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
        };
        if (!nav.wakeLock || (!isFullscreen && activeTab !== 'stage')) return;
        if (document.visibilityState !== 'visible') return;
        const lock = await nav.wakeLock.request('screen');
        if (!active) {
          lock.release().catch(() => {});
          return;
        }
        wakeLockRef.current = lock;
      } catch {}
    };

    if (activeTab === 'stage' || isFullscreen) {
      requestWakeLock();
    } else if (wakeLockRef.current) {
      wakeLockRef.current.release().catch(() => {});
      wakeLockRef.current = null;
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'visible' && (activeTab === 'stage' || isFullscreen)) {
        requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      if (wakeLockRef.current) {
        wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
    };
  }, [activeTab, isFullscreen]);

  const toggleFullscreen = async () => {
    try {
      const doc = document as Document & {
        webkitFullscreenElement?: Element | null;
        webkitExitFullscreen?: () => Promise<void>;
      };
      const el = document.documentElement as HTMLElement & {
        webkitRequestFullscreen?: () => Promise<void>;
      };
      if (document.fullscreenElement || doc.webkitFullscreenElement) {
        if (document.exitFullscreen) {
          await document.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } else {
        if (el.requestFullscreen) {
          await el.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
        } else if (el.webkitRequestFullscreen) {
          await el.webkitRequestFullscreen();
        }
      }
    } catch {}
  };

  // Initialize MIDI & Audio engines (NO SysEx sent on open or MIDI connect)
  useEffect(() => {
    try {
      audioEngine.setTunings(tunings);
      midiEngine.setInitialTunings(tunings);
      rebuildSmartVoiceIndex();
    } catch {}

    let wasConnected = false;
    let scanToastTimer: number | null = null;

    const syncMidiState = () => {
      try {
        const usbConnected = midiEngine.hasConnectedOutput();
        const bleConnected = bleMidiService.isConnected();
        const nowConnected = usbConnected || bleConnected;
        setIsMidiConnected(nowConnected);
        setChannels(midiEngine.getChannels());
        setCurrentModel(midiEngine.getModel());
        const outName = midiEngine.getSelectedOutputName();
        const bleName = bleMidiService.getDeviceName();
        if (outName && bleConnected) {
          setSelectedOutputName(`${outName} + BLE`);
        } else if (outName) {
          setSelectedOutputName(outName);
        } else if (bleConnected) {
          setSelectedOutputName(bleName || 'Bluetooth MIDI');
        } else {
          setSelectedOutputName('KORG Workstation');
        }

        if (nowConnected && !wasConnected) {
          const scanReport = runAutoScanAndPreIndexOnConnect();
          const currentLang = (() => {
            try {
              return localStorage.getItem('korg_lang') === 'en' ? 'en' : 'ar';
            } catch {
              return 'ar';
            }
          })();
          setProtocolNotice(
            currentLang === 'en' ? scanReport.toastMessageEn : scanReport.toastMessageAr
          );
          if (scanToastTimer !== null) window.clearTimeout(scanToastTimer);
          scanToastTimer = window.setTimeout(() => {
            scanToastTimer = null;
            setProtocolNotice(null);
          }, 3400);
        }
        wasConnected = nowConnected;
      } catch {}
    };

    let unsubState: () => void = () => {};
    let unsubBleState: () => void = () => {};

    try {
      unsubState = midiEngine.subscribeState(syncMidiState);
    } catch {}
    try {
      unsubBleState = bleMidiService.subscribeState(syncMidiState);
    } catch {}

    try {
      void midiEngine
        .initialize()
        .then(() => {
          syncMidiState();
        })
        .catch(() => {
          syncMidiState();
        });
    } catch {
      syncMidiState();
    }

    return () => {
      if (scanToastTimer !== null) window.clearTimeout(scanToastTimer);
      try {
        unsubState();
      } catch {}
      try {
        unsubBleState();
      } catch {}
    };
  }, []);

  const handleBackupRestored = (restoredCount?: number) => {
    let nextLang: 'ar' | 'en' = lang;
    try {
      const savedLang = localStorage.getItem('korg_lang');
      if (savedLang === 'ar' || savedLang === 'en') {
        nextLang = savedLang;
        setLang(savedLang);
        document.documentElement.dir = 'ltr';
        document.documentElement.lang = savedLang;
      }
    } catch {}

    const nextSmartId = loadSavedSmartModelId();
    const spec = getSmartModelSpec(nextSmartId);
    setSmartModelId(nextSmartId);

    try {
      const savedBrand = localStorage.getItem('korg_active_brand');
      setActiveBrand(savedBrand === 'yamaha' || savedBrand === 'korg' ? savedBrand : spec.brand);
    } catch {
      setActiveBrand(spec.brand);
    }

    try {
      const savedKbMode = localStorage.getItem(KEYBOARD_MODE_STORAGE_KEY);
      setKeyboardMode(savedKbMode === 'kronos' || savedKbMode === 'pa_series' ? savedKbMode : spec.keyboardMode);
    } catch {
      setKeyboardMode(spec.keyboardMode);
    }

    try {
      const savedYamaha = localStorage.getItem(YAMAHA_MODEL_STORAGE_KEY);
      if (savedYamaha === 'psr_a5000' || savedYamaha === 'genos' || savedYamaha === 'psr_sx' || savedYamaha === 'psr_or700_a3000') {
        setYamahaModel(savedYamaha);
      } else if (spec.yamahaModelId) {
        setYamahaModel(spec.yamahaModelId);
      }
    } catch {}

    setCurrentModel(midiEngine.getModel());
    setChannels(midiEngine.getChannels());
    setUiSettings(loadUiSettings());

    try {
      const rawTunings = localStorage.getItem('korg_active_tunings');
      if (rawTunings) {
        const parsed = JSON.parse(rawTunings) as Partial<Record<NoteName, NoteTuning>>;
        const restoredTunings: Record<NoteName, NoteTuning> = {} as Record<NoteName, NoteTuning>;
        let allValid = true;
        NOTE_NAMES.forEach((note) => {
          const item = parsed?.[note];
          if (item && typeof item.cents === 'number' && typeof item.isQuarterTone === 'boolean') {
            restoredTunings[note] = {
              note,
              nameAr: item.nameAr || NOTE_ARABIC_NAMES[note].ar,
              nameEn: item.nameEn || note,
              isQuarterTone: item.isQuarterTone,
              cents: item.cents,
            };
          } else {
            allValid = false;
          }
        });
        if (allValid) {
          setTunings(restoredTunings);
          audioEngine.setTunings(restoredTunings);
          midiEngine.setInitialTunings(restoredTunings);
        }
      }
    } catch {}

    setIsPro(isProActivated());
    setRestoreRevision(r => r + 1);

    const noticeText = nextLang === 'ar'
      ? `تمت استعادة النسخة الاحتياطية وتطبيق ${typeof restoredCount === 'number' ? restoredCount : 'جميع'} الإعدادات بنجاح!`
      : `Backup restored and ${typeof restoredCount === 'number' ? restoredCount : 'all'} settings applied!`;
    setProtocolNotice(noticeText);
    window.setTimeout(() => {
      setProtocolNotice((prev) => (prev === noticeText ? null : prev));
    }, 3500);
  };

  const openProModal = (featureLabel?: string) => {
    setProModal({ open: true, feature: featureLabel });
  };

  const handleDevSignatureTap = () => {
    const now = Date.now();
    const recentTaps = devTapTimestampsRef.current.filter(ts => now - ts <= 3000);
    recentTaps.push(now);
    if (recentTaps.length >= 5) {
      devTapTimestampsRef.current = [];
      setDevModalOpen(true);
    } else {
      devTapTimestampsRef.current = recentTaps;
    }
  };

  const handleChangeSmartModel = (nextId: SmartModelId) => {
    const spec = applySmartModelConfiguration(nextId, {
      resetChannelsToFactory: false,
      autoRouteChannels: true,
    });
    setSmartModelId(spec.id);
    setActiveBrand(spec.brand);
    setKeyboardMode(spec.keyboardMode);
    if (spec.yamahaModelId) {
      setYamahaModel(spec.yamahaModelId);
    }
    setCurrentModel(midiEngine.getModel());
    setChannels(midiEngine.getChannels());
    const currentLangIsAr = lang === 'ar';
    const noticeText = currentLangIsAr
      ? `${spec.label} · ${spec.protocolSummaryAr}`
      : `${spec.label} · ${spec.protocolSummaryEn}`;
    setProtocolNotice(noticeText);
    window.setTimeout(() => {
      setProtocolNotice((prev) => (prev === noticeText ? null : prev));
    }, 3000);
  };

  const handlePanic = () => {
    midiEngine.sendPanic();
    audioEngine.stopAllNotes();
    audioEngine.stopRhythm();
    setPanicToast(true);
    setTimeout(() => setPanicToast(false), 2500);
  };

  const isAr = lang === 'ar';
  const activeSmartModel = getSmartModelSpec(smartModelId);
  const activeQuarterNotes = NOTE_NAMES.filter(n => tunings[n].isQuarterTone);
  const activeTheme = UI_THEME_PRESETS[uiSettings.theme] || UI_THEME_PRESETS.gold;

  const bassIsActive = bassState.isPlaying || bassState.isRecording;
  const karaokeIsActive = karaokeStatus.isPlaying || karaokeStatus.isRecordingMix;

  const showBassPip = activeTab !== 'bass' && (bassPipEnabled || bassIsActive) && !bassPipDismissed;
  const showKaraokePip = activeTab !== 'karaoke' && (karaokePipEnabled || karaokeIsActive) && !karaokePipDismissed;

  const canRestoreBassPip = activeTab !== 'bass' && bassPipDismissed && (bassIsActive || bassDismissedRestorable);
  const canRestoreKaraokePip = activeTab !== 'karaoke' && karaokePipDismissed && (karaokeIsActive || karaokeDismissedRestorable);

  const handleToggleBassPip = () => {
    if (bassPipEnabled) {
      setBassPipEnabled(false);
      setBassPipDismissed(true);
      setBassDismissedRestorable(false);
    } else {
      setBassPipEnabled(true);
      setBassPipDismissed(false);
      setBassDismissedRestorable(false);
      setIsPipMinimized(false);
    }
  };

  const handleToggleKaraokePip = () => {
    if (karaokePipEnabled) {
      setKaraokePipEnabled(false);
      setKaraokePipDismissed(true);
      setKaraokeDismissedRestorable(false);
    } else {
      setKaraokePipEnabled(true);
      setKaraokePipDismissed(false);
      setKaraokeDismissedRestorable(false);
      setIsPipMinimized(false);
    }
  };

  const handleCloseFloatingPip = () => {
    if (showBassPip) {
      setBassPipEnabled(false);
      setBassPipDismissed(true);
      setBassDismissedRestorable(true);
    }
    if (showKaraokePip) {
      setKaraokePipEnabled(false);
      setKaraokePipDismissed(true);
      setKaraokeDismissedRestorable(true);
    }
  };

  const handleRestoreFloatingPip = () => {
    if (canRestoreBassPip) {
      setBassPipEnabled(true);
      setBassPipDismissed(false);
      setBassDismissedRestorable(false);
    }
    if (canRestoreKaraokePip) {
      setKaraokePipEnabled(true);
      setKaraokePipDismissed(false);
      setKaraokeDismissedRestorable(false);
    }
    setIsPipMinimized(false);
  };

  const computeTabWinScale = (w: number, h: number, maximized: boolean, minimized: boolean) => {
    if (maximized || minimized) return 1;
    const scaleW = w / 360;
    const scaleH = h < 190 ? Math.max(40, h - 34) / 210 : 1;
    return Math.max(0.36, Math.min(1, scaleW, scaleH));
  };

  const applyTabWinScaleToDom = (w: number, h: number) => {
    if (!tabWinScaleRef.current) return;
    const s = computeTabWinScale(w, h, isTabWinMaximized, isTabWinMinimized);
    if (s < 0.999) {
      tabWinScaleRef.current.style.transform = `scale(${s})`;
      tabWinScaleRef.current.style.transformOrigin = 'top left';
      tabWinScaleRef.current.style.width = `${(100 / s).toFixed(3)}%`;
    } else {
      tabWinScaleRef.current.style.transform = '';
      tabWinScaleRef.current.style.transformOrigin = '';
      tabWinScaleRef.current.style.width = '100%';
    }
  };

  const handleTabWinDragStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.button !== 0 && e.pointerType === 'mouse') || isTabWinMaximized || tabWinResizeRef.current) return;
    const target = e.target as HTMLElement;

    // Interactive Elements Bypass: buttons, inputs, sliders, selects, links, clickable roles
    if (target.closest('button, input, select, textarea, a, [role="button"], [data-no-drag="true"], [data-resize-handle="true"]')) {
      return;
    }

    tabWinDragRef.current = {
      pointerId: e.pointerId,
      startPosX: tabWinPosRef.current.x,
      startPosY: tabWinPosRef.current.y,
      startClientX: e.clientX,
      startClientY: e.clientY,
      active: false,
      lastX: tabWinPosRef.current.x,
      lastY: tabWinPosRef.current.y,
    };
  };

  const handleTabWinDragMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = tabWinDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId || !tabWinRef.current) return;
    const dx = e.clientX - drag.startClientX;
    const dy = e.clientY - drag.startClientY;

    if (!drag.active) {
      if (Math.hypot(dx, dy) <= 4) return;
      drag.active = true;
      tabWinSuppressClickRef.current = true;
      try {
        tabWinRef.current.setPointerCapture(e.pointerId);
      } catch {}
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const nextX = Math.max(-Math.round(tabWinSizeRef.current.width * 0.6), Math.min(vw - 48, drag.startPosX + dx));
    const nextY = Math.max(0, Math.min(vh - 48, drag.startPosY + dy));

    drag.lastX = nextX;
    drag.lastY = nextY;
    tabWinRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
  };

  const handleTabWinDragEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = tabWinDragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    tabWinDragRef.current = null;

    if (drag.active) {
      try {
        if (tabWinRef.current?.hasPointerCapture(e.pointerId)) {
          tabWinRef.current.releasePointerCapture(e.pointerId);
        }
      } catch {}
      setTabWinPos({ x: Math.round(drag.lastX), y: Math.round(drag.lastY) });
      window.setTimeout(() => {
        tabWinSuppressClickRef.current = false;
      }, 60);
    }
  };

  const handleTabWinClickCapture = (e: React.MouseEvent) => {
    if (tabWinSuppressClickRef.current) {
      e.preventDefault();
      e.stopPropagation();
      tabWinSuppressClickRef.current = false;
    }
  };

  const handleTabWinResizeStart = (edge: string, e: React.PointerEvent<HTMLElement>) => {
    if ((e.button !== 0 && e.pointerType === 'mouse') || isTabWinMaximized || isTabWinMinimized) return;
    e.stopPropagation();
    tabWinDragRef.current = null;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {}
    const rect = tabWinRef.current?.getBoundingClientRect();
    const startW = rect?.width || tabWinSizeRef.current.width;
    const startH = rect?.height || tabWinSizeRef.current.height;
    tabWinResizeRef.current = {
      pointerId: e.pointerId,
      edge,
      startX: e.clientX,
      startY: e.clientY,
      startW,
      startH,
      startPosX: tabWinPosRef.current.x,
      startPosY: tabWinPosRef.current.y,
      lastW: startW,
      lastH: startH,
      lastPosX: tabWinPosRef.current.x,
      lastPosY: tabWinPosRef.current.y,
    };
  };

  const handleTabWinResizeMove = (e: React.PointerEvent<HTMLElement>) => {
    const r = tabWinResizeRef.current;
    if (!r || r.pointerId !== e.pointerId || !tabWinRef.current) return;
    e.stopPropagation();
    const dx = e.clientX - r.startX;
    const dy = e.clientY - r.startY;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let nextW = r.startW;
    let nextH = r.startH;
    let nextX = r.startPosX;
    let nextY = r.startPosY;

    if (r.edge.includes('right')) {
      nextW = Math.max(150, Math.min(vw - r.startPosX - 4, r.startW + dx));
    }
    if (r.edge.includes('left')) {
      const candidateW = r.startW - dx;
      const clampedW = Math.max(150, Math.min(r.startPosX + r.startW - 4, candidateW));
      nextX = r.startPosX + (r.startW - clampedW);
      nextW = clampedW;
    }
    if (r.edge.includes('bottom')) {
      nextH = Math.max(110, Math.min(vh - r.startPosY - 4, r.startH + dy));
    }
    if (r.edge.includes('top')) {
      const candidateH = r.startH - dy;
      const clampedH = Math.max(110, Math.min(r.startPosY + r.startH - 4, candidateH));
      nextY = r.startPosY + (r.startH - clampedH);
      nextH = clampedH;
    }

    r.lastW = nextW;
    r.lastH = nextH;
    r.lastPosX = nextX;
    r.lastPosY = nextY;

    tabWinRef.current.style.width = `${nextW}px`;
    tabWinRef.current.style.height = `${nextH}px`;
    tabWinRef.current.style.transform = `translate3d(${nextX}px, ${nextY}px, 0)`;
    applyTabWinScaleToDom(nextW, nextH);
  };

  const handleTabWinResizeEnd = (e: React.PointerEvent<HTMLElement>) => {
    const r = tabWinResizeRef.current;
    if (!r || r.pointerId !== e.pointerId) return;
    tabWinResizeRef.current = null;
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {}
    setTabWinSize({ width: Math.round(r.lastW), height: Math.round(r.lastH) });
    setTabWinPos({ x: Math.round(r.lastPosX), y: Math.round(r.lastPosY) });
  };

  const handleTabWinZoom = (factor: number) => {
    if (isTabWinMaximized) setIsTabWinMaximized(false);
    if (isTabWinMinimized) setIsTabWinMinimized(false);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    setTabWinSize((prev) => {
      const nextW = Math.max(150, Math.min(vw - 12, Math.round(prev.width * factor)));
      const nextH = Math.max(110, Math.min(vh - 16, Math.round(prev.height * factor)));
      setTabWinPos((p) => ({
        x: Math.max(6, Math.min(p.x, Math.max(6, vw - nextW - 6))),
        y: Math.max(6, Math.min(p.y, Math.max(6, vh - nextH - 6))),
      }));
      return { width: nextW, height: nextH };
    });
  };

  const TAB_WINDOW_META: Record<Exclude<AppTabId, 'stage'>, { titleAr: string; titleEn: string; icon: React.ReactNode }> = {
    tashreeq: {
      titleAr: 'تشريق المقامات (Scale Tuning)',
      titleEn: 'Scale Tuning (Tashreeq)',
      icon: <Sliders className="w-4 h-4 text-[#F5D061]" />,
    },
    pitch: {
      titleAr: 'بيتش ومودوليشن (Pitch & Mod)',
      titleEn: 'Pitch & Modulation',
      icon: <MoveHorizontal className="w-4 h-4 text-[#7DD3FC]" />,
    },
    karaoke: {
      titleAr: 'استوديو الكاريوكي (Karaoke)',
      titleEn: 'Karaoke Studio',
      icon: <Mic className="w-4 h-4 text-[#F5D061]" />,
    },
    bass: {
      titleAr: 'عازف الباز التلقائي (Auto-Bass)',
      titleEn: 'Auto-Bass Engine',
      icon: <Activity className="w-4 h-4 text-[#38BDF8]" />,
    },
    breath: {
      titleAr: 'النفخ بالميكروفون (Breath Controller)',
      titleEn: 'Breath Controller',
      icon: <Wind className="w-4 h-4 text-[#38BDF8]" />,
    },
    effects: {
      titleAr: 'الماسترينغ والمؤثرات (MAXX EQ)',
      titleEn: 'MAXX EQ & Audio Mixer',
      icon: <Sparkles className="w-4 h-4 text-[#BAE6FD]" />,
    },
    pa_manager: {
      titleAr: 'إدارة السيتات والبادات (Set Manager)',
      titleEn: 'Set & Pad Manager',
      icon: <FolderCog className="w-4 h-4 text-[#F5D061]" />,
    },
    settings: {
      titleAr: 'إعدادات MIDI والأجهزة',
      titleEn: 'MIDI Setup & Preferences',
      icon: <Settings className="w-4 h-4 text-[#BAE6FD]" />,
    },
    ai_copilot: {
      titleAr: 'المساعد الذكي (AI Copilot)',
      titleEn: 'AI Copilot Page',
      icon: <Bot className="w-4 h-4 text-[#38BDF8]" />,
    },
  };

  const isFloatingTabOpen = activeTab !== 'stage';
  const activeTabMeta = activeTab !== 'stage' ? TAB_WINDOW_META[activeTab] : null;

  return (
    <div
      dir="ltr"
      onContextMenu={(e) => {
        const tag = (e.target as HTMLElement)?.tagName;
        if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
        }
      }}
      className="safe-area-fullscreen stage-smooth-surface min-h-full h-auto w-full m-0 p-0 border-0 rounded-none touch-pan-y bg-[#050507] text-[#F8FAFC] flex flex-col font-sans selection:bg-[#38BDF8]/25 selection:text-[#BAE6FD]"
    >
      <div dir="ltr" className="flex-1 flex flex-col w-full ui-brightness-target m-0 p-0 border-0 rounded-none bg-[#050507]">
      
      {/* Top Header */}
      <Header
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        lang={lang}
        setLang={setLang}
        onPanic={handlePanic}
        onOpenUiSettings={() => setIsUiDrawerOpen(true)}
        onSignatureTap={handleDevSignatureTap}
        onOpenPro={() => openProModal()}
        themeId={uiSettings.theme}
        isMidiConnected={isMidiConnected}
        selectedOutputName={selectedOutputName}
        isPro={isPro}
        activeBrand={activeBrand}
        onSelectBrand={setActiveBrand}
        keyboardMode={keyboardMode}
        onChangeKeyboardMode={setKeyboardMode}
        yamahaModel={yamahaModel}
        onChangeYamahaModel={setYamahaModel}
        smartModelId={smartModelId}
        onChangeSmartModel={handleChangeSmartModel}
        onOpenSetupGuide={() => setIsConnectionGuideOpen(true)}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        hasAppUpdate={autoUpdateState.updateAvailable}
        tapticEnabled={tapticEnabled}
        onToggleTaptic={() => tapticSoundEngine.toggle()}
        midiPulseActive={midiPulseActive}
        midiPulseDir={midiPulseDir}
        onOpenAiAssistant={() => setIsAiAssistantOpen(true)}
        onOpenAppUpdate={() => {
          if (autoUpdateState.updateAvailable) {
            appAutoUpdater.openUpdateModal();
            return;
          }
          void appAutoUpdater.checkNow(true).then((found) => {
            if (!found) {
              const msg = !navigator.onLine
                ? isAr
                  ? 'أنت في وضع أوفلاين حالياً — يعمل التطبيق بدون إنترنت'
                  : 'Offline Mode — running locally'
                : isAr
                ? 'التطبيق محدّث بالفعل إلى أحدث إصدار ✓'
                : 'App is already up to date ✓';
              setProtocolNotice(msg);
              window.setTimeout(() => {
                setProtocolNotice((prev) => (prev === msg ? null : prev));
              }, 2600);
            }
          });
        }}
      />

      {/* Slim Pro Studio Hardware Status Strip */}
      <section dir="ltr" className="bg-[#050507] px-1.5 sm:px-2.5 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.65)]">
        <div className="w-full flex flex-wrap items-center justify-between gap-2 text-xs">
          
          {/* Active Model & Scale */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-1.5 text-neutral-300 font-mono min-w-0">
              <Cpu className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
              <span className="font-bold text-[#F8FAFC] leading-tight truncate">
                {activeSmartModel.label}
              </span>
            </div>
            <span className="text-[#1F2937] hidden sm:inline">|</span>
            <div className="flex items-center gap-1.5">
              <span className="text-neutral-500">{isAr ? 'التشريق:' : 'Scale:'}</span>
              <span className="font-mono font-bold text-[#BAE6FD]">
                {activeQuarterNotes.length > 0
                  ? `${activeQuarterNotes.map(n => NOTE_ARABIC_NAMES[n].ar).join(' · ')} (-50¢)`
                  : (isAr ? 'طبيعي (0¢)' : 'Natural (0¢)')}
              </span>
            </div>
          </div>

          {/* Quick Arranger, USB/BLE Status & Quick Connection Guide (?) */}
          <div className="flex items-center gap-2.5 text-neutral-400 font-mono text-[11px]">
            <span className="hidden md:inline">
              {isAr ? 'العزف:' : 'Upper 1:'} <strong className="text-[#F8FAFC]">Ch {channels.upper1}</strong>
            </span>
            <span className="hidden md:inline">
              {isAr ? 'الباز:' : 'Bass:'} <strong className="text-[#BAE6FD]">Ch 5</strong>
            </span>
            <span className="hidden md:inline">
              {isAr ? 'الإيقاع:' : 'Arr:'} <strong className="text-[#F8FAFC]">Ch {channels.arranger}</strong>
            </span>

            <div className="inline-flex items-center gap-1.5">
              {activeTab !== 'stage' && (
                <button
                  type="button"
                  onClick={() => setIsTabFloating((f) => !f)}
                  title={isAr ? 'تشغيل أو إيقاف النافذة العائمة للصفحة الحالية' : 'Toggle floating window for current page'}
                  className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-mono font-bold text-[10px] transition-all active:scale-95 ${
                    isTabFloating
                      ? 'hardware-keycap-gold text-[#0B0D12] shadow-[0_0_12px_rgba(245,208,97,0.45)]'
                      : 'bg-[#0C0D12] text-[#BAE6FD] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.7)] hover:bg-[#12141C]'
                  }`}
                >
                  <Pin className="w-3 h-3 text-[#F5D061]" />
                  <span>{isTabFloating ? (isAr ? 'Float: تشغيل' : 'Float: ON') : (isAr ? 'Float: إيقاف' : 'Float: OFF')}</span>
                </button>
              )}

              {(canRestoreBassPip || canRestoreKaraokePip) && (
                <button
                  type="button"
                  onClick={handleRestoreFloatingPip}
                  title={isAr ? 'استعادة النافذة العائمة' : 'Restore Floating PiP'}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#0C0D12] hover:bg-[#14151C] shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_2px_8px_rgba(0,0,0,0.7)] text-[#BAE6FD] font-bold text-[10px] active:scale-95"
                >
                  <Pin className="w-3 h-3 text-[#38BDF8]" />
                  <span>{isAr ? 'استعادة النافذة' : 'Restore PiP'}</span>
                </button>
              )}

              <span
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-bold text-[10px] ${
                  isMidiConnected
                    ? 'bg-emerald-950/60 text-emerald-300 shadow-[0_0_12px_rgba(16,185,129,0.22),inset_0_1px_0_rgba(16,185,129,0.2)]'
                    : 'bg-[#0C0D12] text-neutral-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    isMidiConnected
                      ? 'bg-emerald-400 shadow-[0_0_6px_#10B981]'
                      : 'bg-neutral-500'
                  }`}
                />
                <span>
                  {isMidiConnected
                    ? `USB/BLE · ${activeSmartModel.shortLabel}`
                    : 'USB / BLE'}
                </span>
              </span>

              <button
                type="button"
                onClick={() => setIsConnectionGuideOpen(true)}
                aria-label={isAr ? 'دليل التوصيل السريع' : 'Quick Connection Guide'}
                title={isAr ? 'دليل التوصيل السريع (USB / BLE)' : 'Quick Connection Guide (USB / BLE)'}
                className="w-5 h-5 rounded-full bg-[#0C0D12] hover:bg-[#14151C] shadow-[inset_0_1px_0_rgba(245,208,97,0.18),0_2px_8px_rgba(0,0,0,0.75)] text-[#F5D061] font-black text-[11px] inline-flex items-center justify-center active:scale-95"
              >
                ?
              </button>
            </div>
          </div>

        </div>
      </section>

      {/* Permanent Background Stage Workspace (Always Active & Ready) */}
      <main dir="ltr" key={restoreRevision} className="flex-1 w-full px-0.5 sm:px-1 py-1 flex flex-col min-h-0">
        <ErrorBoundary lang={lang} sectionName={activeTab}>
          <div className={activeTab === 'stage' || isTabFloating ? 'block flex-1 min-h-0' : 'hidden'}>
            <KorgStageView
              tunings={tunings}
              setTunings={setTunings}
              isPro={isPro}
              onRequirePro={openProModal}
              lang={lang}
              uiSettings={uiSettings}
              keyboardMode={keyboardMode}
              activeBrand={activeBrand}
              yamahaModel={yamahaModel}
              smartModelId={smartModelId}
              isFullscreen={isFullscreen}
              onToggleFullscreen={toggleFullscreen}
              onOpenAiAssistant={() => setIsAiAssistantOpen(true)}
              onOpenVoiceCopilot={() => setIsVoiceCopilotOpen(true)}
            />
          </div>

          {!isTabFloating && activeTab === 'tashreeq' && (
            <TashreeqSection
              tunings={tunings}
              setTunings={setTunings}
              isPro={isPro}
              onRequirePro={openProModal}
              lang={lang}
              activeBrand={activeBrand}
              yamahaModel={yamahaModel}
              smartModelId={smartModelId}
            />
          )}

          {!isTabFloating && activeTab === 'pitch' && (
            <PitchPageSection
              channel={channels.upper1}
              lang={lang}
            />
          )}

          {!isTabFloating && karaokeMounted && (
            <div className={activeTab === 'karaoke' ? 'block' : 'hidden'}>
              <KaraokePageSection
                lang={lang}
                isActiveTab={activeTab === 'karaoke'}
                pipEnabled={karaokePipEnabled}
                onTogglePip={handleToggleKaraokePip}
                onPipStateChange={setKaraokeStatus}
                pipActionsRef={karaokeActionsRef}
              />
            </div>
          )}

          {!isTabFloating && activeTab === 'bass' && (
            <AutoBassPageSection
              lang={lang}
              pipEnabled={bassPipEnabled}
              onTogglePip={handleToggleBassPip}
            />
          )}

          {!isTabFloating && activeTab === 'breath' && (
            <BreathPageSection
              lang={lang}
            />
          )}

          {!isTabFloating && activeTab === 'effects' && (
            <EffectsMixerSection lang={lang} />
          )}

          {!isTabFloating && activeTab === 'pa_manager' && (
            <PaManagerSection
              isPro={isPro}
              onRequirePro={openProModal}
              onPadsImported={() => setRestoreRevision(r => r + 1)}
              onGoToStage={() => setActiveTab('stage')}
              lang={lang}
              activeBrand={activeBrand}
              yamahaModel={yamahaModel}
            />
          )}

          {!isTabFloating && activeTab === 'ai_copilot' && (
            <AiCopilotPageSection
              lang={lang}
              activeBrand={activeBrand}
              keyboardMode={keyboardMode}
              activeQuarterNotes={activeQuarterNotes}
              activeTab={activeTab}
              onApplyMaqam={(notes, name) => {
                const updatedTunings = { ...tunings };
                NOTE_NAMES.forEach((n) => {
                  updatedTunings[n] = {
                    ...updatedTunings[n],
                    isQuarterTone: notes.includes(n),
                  };
                });
                setTunings(updatedTunings);
              }}
              onResetTashreeq={() => {
                const resetTunings = { ...tunings };
                NOTE_NAMES.forEach((n) => {
                  resetTunings[n] = { ...resetTunings[n], isQuarterTone: false };
                });
                setTunings(resetTunings);
              }}
              onPanic={() => {
                midiEngine.sendPanic();
              }}
            />
          )}

          {!isTabFloating && activeTab === 'settings' && (
            <MidiSettingsSection
              currentModel={currentModel}
              setCurrentModel={setCurrentModel}
              onBackupRestored={handleBackupRestored}
              isPro={isPro}
              onRequirePro={openProModal}
              lang={lang}
              uiSettings={uiSettings}
              onChangeUiSettings={setUiSettings}
              onOpenUiSettings={() => setIsUiDrawerOpen(true)}
              smartModelId={smartModelId}
              onResetToModelDefaults={() => {
                setChannels(midiEngine.getChannels());
                setCurrentModel(midiEngine.getModel());
              }}
            />
          )}
        </ErrorBoundary>
      </main>

      {/* Unified Floating Draggable & Resizable Platinum Window (When manual Float is ON) */}
      {(() => {
        const isTabWindowVisible = activeTab !== 'stage' && isTabFloating;
        const tabScale = computeTabWinScale(tabWinSize.width, tabWinSize.height, isTabWinMaximized, isTabWinMinimized);
        const isNarrowTabWin = !isTabWinMaximized && tabWinSize.width < 230;
        return (isTabWindowVisible || karaokeMounted) && (
          <div
            ref={tabWinRef}
            dir="ltr"
            onPointerDown={isTabWindowVisible ? handleTabWinDragStart : undefined}
            onPointerMove={isTabWindowVisible ? handleTabWinDragMove : undefined}
            onPointerUp={isTabWindowVisible ? handleTabWinDragEnd : undefined}
            onPointerCancel={isTabWindowVisible ? handleTabWinDragEnd : undefined}
            onClickCapture={isTabWindowVisible ? handleTabWinClickCapture : undefined}
            style={
              isTabWindowVisible
                ? isTabWinMaximized
                  ? {
                      position: 'fixed',
                      left: 0,
                      top: 0,
                      transform: 'translate3d(8px, 8px, 0)',
                      width: 'calc(100vw - 16px)',
                      height: isTabWinMinimized ? 'auto' : 'calc(100vh - 16px)',
                      zIndex: 45,
                      willChange: 'transform',
                    }
                  : {
                      position: 'fixed',
                      left: 0,
                      top: 0,
                      transform: `translate3d(${tabWinPos.x}px, ${tabWinPos.y}px, 0)`,
                      width: `${tabWinSize.width}px`,
                      height: isTabWinMinimized ? 'auto' : `${tabWinSize.height}px`,
                      zIndex: 45,
                      willChange: 'transform',
                      userSelect: 'none',
                    }
                : undefined
            }
            className={
              isTabWindowVisible
                ? 'relative'
                : 'hidden'
            }
          >
            {/* 8-Direction Invisible 16px Edge & Corner Touch Resize Handles */}
            {isTabWindowVisible && !isTabWinMinimized && !isTabWinMaximized && (
              <>
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('top', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -top-2 left-4 right-4 h-4 cursor-ns-resize z-30"
                />
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('bottom', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -bottom-2 left-4 right-4 h-4 cursor-ns-resize z-30"
                />
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('left', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -left-2 top-4 bottom-4 w-4 cursor-ew-resize z-30"
                />
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('right', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -right-2 top-4 bottom-4 w-4 cursor-ew-resize z-30"
                />
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('top-left', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -top-2 -left-2 w-7 h-7 cursor-nwse-resize z-40"
                />
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('top-right', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -top-2 -right-2 w-7 h-7 cursor-nesw-resize z-40"
                />
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('bottom-left', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -bottom-2 -left-2 w-7 h-7 cursor-nesw-resize z-40"
                />
                <div
                  data-resize-handle="true"
                  onPointerDown={(e) => handleTabWinResizeStart('bottom-right', e)}
                  onPointerMove={handleTabWinResizeMove}
                  onPointerUp={handleTabWinResizeEnd}
                  onPointerCancel={handleTabWinResizeEnd}
                  style={{ touchAction: 'none' }}
                  className="absolute -bottom-2 -right-2 w-7 h-7 cursor-nwse-resize z-40 flex items-end justify-end p-2 text-[#E2E8F0]"
                >
                  <svg viewBox="0 0 12 12" className="w-3.5 h-3.5 text-[#CBD5E1]/90">
                    <path d="M10 2L2 10M10 6L6 10M10 9.5L9.5 10" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
                  </svg>
                </div>
              </>
            )}

            {/* Luxury Brushed Platinum Inner Shell */}
            <div
              className={
                isTabWindowVisible
                  ? 'w-full h-full flex flex-col rounded-2xl bg-[#0A0C10]/96 backdrop-blur-xl border border-[#E2E8F0]/55 ring-1 ring-inset ring-[#94A3B8]/35 shadow-[0_24px_64px_rgba(0,0,0,0.96),0_0_28px_rgba(226,232,240,0.14)] overflow-hidden'
                  : 'hidden'
              }
            >
              {/* Draggable Brushed Platinum Floating Title Bar */}
              {isTabWindowVisible && activeTabMeta && (
                <div
                  style={{ touchAction: 'none', userSelect: 'none' }}
                  className={`flex items-center justify-between gap-1 ${
                    isNarrowTabWin ? 'px-1.5 py-1.5' : 'px-3 py-2'
                  } bg-gradient-to-r from-[#131720] via-[#0A0C10] to-[#0E1117] border-b border-[#E2E8F0]/15 shrink-0 ${
                    isTabWinMaximized ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <GripHorizontal className="w-3.5 h-3.5 text-[#CBD5E1]/75 shrink-0" />
                    <span className="shrink-0 flex items-center justify-center">
                      {activeTabMeta.icon}
                    </span>
                    <span className="text-xs sm:text-sm font-black text-[#F1F5F9] truncate tracking-wide">
                      {isAr ? activeTabMeta.titleAr : activeTabMeta.titleEn}
                    </span>
                  </div>

                  <div className="flex items-center gap-0.5 sm:gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleTabWinZoom(0.88)}
                      aria-label={isAr ? 'تصغير الحجم' : 'Shrink Window'}
                      className={`${
                        isNarrowTabWin ? 'w-5 h-5' : 'w-7 h-7'
                      } rounded-lg bg-[#11151C] hover:bg-[#1E2430] border border-[#E2E8F0]/20 text-[#E2E8F0] flex items-center justify-center active:scale-90 transition-all`}
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleTabWinZoom(1.14)}
                      aria-label={isAr ? 'تكبير الحجم' : 'Expand Window'}
                      className={`${
                        isNarrowTabWin ? 'w-5 h-5' : 'w-7 h-7'
                      } rounded-lg bg-[#11151C] hover:bg-[#1E2430] border border-[#E2E8F0]/20 text-[#E2E8F0] flex items-center justify-center active:scale-90 transition-all`}
                    >
                      <Plus className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsTabWinMinimized((m) => !m)}
                      aria-label={isTabWinMinimized ? (isAr ? 'فتح النافذة' : 'Expand Bar') : (isAr ? 'طيّ النافذة' : 'Minimize Window')}
                      className={`${
                        isNarrowTabWin ? 'w-5 h-5' : 'w-7 h-7'
                      } rounded-lg flex items-center justify-center active:scale-90 transition-all ${
                        isTabWinMinimized
                          ? 'bg-[#1E2430] border border-[#E2E8F0]/45 text-[#F8FAFC]'
                          : 'bg-[#11151C] hover:bg-[#1E2430] border border-[#E2E8F0]/20 text-white'
                      }`}
                    >
                      <Minimize2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsTabWinMinimized(false);
                        setIsTabWinMaximized((m) => !m);
                      }}
                      aria-label={isTabWinMaximized ? (isAr ? 'استعادة الحجم' : 'Restore Size') : (isAr ? 'ملء الشاشة' : 'Maximize Window')}
                      className={`${
                        isNarrowTabWin ? 'w-5 h-5' : 'w-7 h-7'
                      } rounded-lg flex items-center justify-center active:scale-90 transition-all ${
                        isTabWinMaximized
                          ? 'bg-[#1E2430] border border-[#E2E8F0]/45 text-[#F8FAFC]'
                          : 'bg-[#11151C] hover:bg-[#1E2430] border border-[#E2E8F0]/20 text-white'
                      }`}
                    >
                      <Maximize2 className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsTabFloating(false)}
                      aria-label={isAr ? 'إغلاق النافذة' : 'Close Window'}
                      className={`${
                        isNarrowTabWin ? 'w-5 h-5' : 'w-7 h-7'
                      } rounded-lg bg-rose-950/85 hover:bg-rose-900 border border-rose-400/25 text-rose-200 flex items-center justify-center active:scale-90 transition-all`}
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {/* Scrollable & Auto-Scaled Floating Tab Content */}
              <div
                ref={tabWinBodyRef}
                className={
                  isTabWindowVisible && !isTabWinMinimized
                    ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain touch-pan-y'
                    : 'hidden'
                }
              >
                <div
                  ref={tabWinScaleRef}
                  style={
                    tabScale < 0.999
                      ? {
                          transform: `scale(${tabScale})`,
                          transformOrigin: 'top left',
                          width: `${(100 / tabScale).toFixed(3)}%`,
                        }
                      : { width: '100%' }
                  }
                  className="p-2 sm:p-3.5"
                >
                  <ErrorBoundary lang={lang} sectionName={activeTab}>
                    {activeTab === 'tashreeq' && (
                      <TashreeqSection
                        tunings={tunings}
                        setTunings={setTunings}
                        isPro={isPro}
                        onRequirePro={openProModal}
                        lang={lang}
                        activeBrand={activeBrand}
                        yamahaModel={yamahaModel}
                        smartModelId={smartModelId}
                      />
                    )}

                    {activeTab === 'pitch' && (
                      <PitchPageSection
                        channel={channels.upper1}
                        lang={lang}
                      />
                    )}

                    {karaokeMounted && (
                      <div className={activeTab === 'karaoke' ? 'block' : 'hidden'}>
                        <KaraokePageSection
                          lang={lang}
                          isActiveTab={activeTab === 'karaoke'}
                          pipEnabled={karaokePipEnabled}
                          onTogglePip={handleToggleKaraokePip}
                          onPipStateChange={setKaraokeStatus}
                          pipActionsRef={karaokeActionsRef}
                        />
                      </div>
                    )}

                    {activeTab === 'bass' && (
                      <AutoBassPageSection
                        lang={lang}
                        pipEnabled={bassPipEnabled}
                        onTogglePip={handleToggleBassPip}
                      />
                    )}

                    {activeTab === 'breath' && (
                      <BreathPageSection
                        lang={lang}
                      />
                    )}

                    {activeTab === 'effects' && (
                      <EffectsMixerSection lang={lang} />
                    )}

                    {activeTab === 'pa_manager' && (
                      <PaManagerSection
                        isPro={isPro}
                        onRequirePro={openProModal}
                        onPadsImported={() => setRestoreRevision(r => r + 1)}
                        onGoToStage={() => setActiveTab('stage')}
                        lang={lang}
                        activeBrand={activeBrand}
                        yamahaModel={yamahaModel}
                      />
                    )}

                    {activeTab === 'settings' && (
                      <MidiSettingsSection
                        currentModel={currentModel}
                        setCurrentModel={setCurrentModel}
                        onBackupRestored={handleBackupRestored}
                        isPro={isPro}
                        onRequirePro={openProModal}
                        lang={lang}
                        uiSettings={uiSettings}
                        onChangeUiSettings={setUiSettings}
                        onOpenUiSettings={() => setIsUiDrawerOpen(true)}
                        smartModelId={smartModelId}
                        onResetToModelDefaults={() => {
                          setChannels(midiEngine.getChannels());
                          setCurrentModel(midiEngine.getModel());
                        }}
                      />
                    )}
                  </ErrorBoundary>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Panic Feedback Toast */}
      {panicToast && (
        <div className="fixed top-20 start-1/2 -translate-x-1/2 z-50 bg-red-950/95 text-red-100 px-6 py-3 rounded-xl shadow-[0_14px_36px_rgba(0,0,0,0.9),0_0_20px_rgba(239,68,68,0.28)] flex items-center gap-2.5 text-xs font-bold">
          <ShieldAlert className="w-5 h-5 text-red-400" />
          <span>
            {isAr 
              ? 'تم إيقاف جميع الأصوات وإعادة ضبط وحدة التحكم.' 
              : 'PANIC: All notes muted and controllers reset.'}
          </span>
        </div>
      )}

      {/* Subtle Hardware Footer (hidden in fullscreen Stage mode for clean screen lock) */}
      {!(isFullscreen && activeTab === 'stage') && (
        <footer dir="ltr" className="bg-[#050507] py-4 px-2 sm:px-4 mt-auto shadow-[0_-10px_28px_rgba(0,0,0,0.8)]">
          <div className="w-full flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-neutral-400">
            <div>
              <span className="font-extrabold text-[#F5D061]">Korg &amp; Yamaha Pro</span>
              <span className="mx-1.5 text-neutral-600">·</span>
              <span className="font-bold tracking-wider uppercase text-[#D4AF37]">WAEL CHETOUI</span>
              <span className="mx-2">·</span>
              <span>{isAr ? 'التحكم الاحترافي في أورغات KORG و Yamaha' : 'Pro Workstation Controller for KORG & Yamaha'}</span>
            </div>
            <div className="flex items-center gap-4">
              <button
                onClick={() => setActiveTab('settings')}
                className="hover:text-neutral-200 transition-colors"
              >
                {isAr ? 'إعدادات MIDI' : 'MIDI Log'}
              </button>
              <span className="font-mono font-bold text-[#7DD3FC]">v1.0.22</span>
            </div>
          </div>
        </footer>
      )}
      </div>

      {/* Collapsible Side Display & Theme Settings Drawer */}
      <UiCustomizationDrawer
        isOpen={isUiDrawerOpen}
        onClose={() => setIsUiDrawerOpen(false)}
        settings={uiSettings}
        onChange={setUiSettings}
        lang={lang}
      />

      {/* AI Assistant Modal (Troubleshooting & Activation) */}
      <AiAssistantModal
        isOpen={isAiAssistantOpen}
        onClose={() => setIsAiAssistantOpen(false)}
        lang={lang}
        onApplyMaqam={(quarterNotes, maqamName) => {
          const nextTunings = {} as Record<NoteName, NoteTuning>;
          NOTE_NAMES.forEach((n) => {
            const isTuned = quarterNotes.includes(n);
            nextTunings[n] = {
              note: n,
              nameAr: NOTE_ARABIC_NAMES[n].ar,
              nameEn: n,
              isQuarterTone: isTuned,
              cents: isTuned ? -50 : 0,
            };
          });
          setTunings(nextTunings);
          audioEngine.setTunings(nextTunings);
          const resolvedSmartId = smartModelId || loadSavedSmartModelId();
          sendSmartScaleTuning(nextTunings, resolvedSmartId);
          setProtocolNotice(isAr ? `✓ تم تطبيق مقام ${maqamName}` : `✓ Applied scale ${maqamName}`);
          window.setTimeout(() => setProtocolNotice(null), 2500);
        }}
        onResetTashreeq={() => {
          const resetTunings = {} as Record<NoteName, NoteTuning>;
          NOTE_NAMES.forEach((n) => {
            resetTunings[n] = {
              note: n,
              nameAr: NOTE_ARABIC_NAMES[n].ar,
              nameEn: n,
              isQuarterTone: false,
              cents: 0,
            };
          });
          setTunings(resetTunings);
          audioEngine.setTunings(resetTunings);
          const resolvedSmartId = smartModelId || loadSavedSmartModelId();
          sendSmartScaleTuning(resetTunings, resolvedSmartId);
          setProtocolNotice(isAr ? '✓ تم ضبط المقام على الطبيعي (0¢)' : '✓ Reset scale to natural (0¢)');
          window.setTimeout(() => setProtocolNotice(null), 2500);
        }}
        activeQuarterNotes={Object.values(tunings).filter((t) => t.isQuarterTone).map((t) => t.note)}
        onOpenProActivation={() => openProModal()}
        onPanic={handlePanic}
      />

      {/* Proactive MIDI & Cable Sentinel Alert Banner */}
      <ProactiveMidiSentinelBanner
        alert={sentinelAlert}
        isAr={isAr}
        onDismiss={() => midiSentinelService.dismissCurrentAlert()}
        onOpenCopilotGuide={(alertObj) => {
          const guideText = isAr ? alertObj.copilotGuideAr : alertObj.copilotGuideEn;
          setCopilotSeed({
            id: alertObj.id,
            assistantText: guideText,
            autoListen: false,
          });
          midiSentinelService.dismissCurrentAlert();
          setIsVoiceCopilotOpen(true);
        }}
      />

      {/* Online-Only AI Voice & MIDI Copilot Modal */}
      <AiVoiceCopilotModal
        isOpen={isVoiceCopilotOpen}
        onClose={() => setIsVoiceCopilotOpen(false)}
        lang={lang}
        activeBrand={activeBrand}
        keyboardMode={keyboardMode}
        activeQuarterNotes={activeQuarterNotes}
        activeTab={activeTab}
        autoStartVoice={false}
        proactiveGuideSeed={copilotSeed}
        onApplyMaqam={(quarterNotes, maqamName) => {
          const nextTunings = {} as Record<NoteName, NoteTuning>;
          NOTE_NAMES.forEach((n) => {
            const isTuned = quarterNotes.includes(n);
            nextTunings[n] = {
              note: n,
              nameAr: NOTE_ARABIC_NAMES[n].ar,
              nameEn: n,
              isQuarterTone: isTuned,
              cents: isTuned ? -50 : 0,
            };
          });
          setTunings(nextTunings);
          audioEngine.setTunings(nextTunings);
          const resolvedSmartId = smartModelId || loadSavedSmartModelId();
          sendSmartScaleTuning(nextTunings, resolvedSmartId);
          setProtocolNotice(isAr ? `✓ تم تطبيق مقام ${maqamName}` : `✓ Applied scale ${maqamName}`);
          window.setTimeout(() => setProtocolNotice(null), 2500);
        }}
        onResetTashreeq={() => {
          const resetTunings = {} as Record<NoteName, NoteTuning>;
          NOTE_NAMES.forEach((n) => {
            resetTunings[n] = {
              note: n,
              nameAr: NOTE_ARABIC_NAMES[n].ar,
              nameEn: n,
              isQuarterTone: false,
              cents: 0,
            };
          });
          setTunings(resetTunings);
          audioEngine.setTunings(resetTunings);
          const resolvedSmartId = smartModelId || loadSavedSmartModelId();
          sendSmartScaleTuning(resetTunings, resolvedSmartId);
          setProtocolNotice(isAr ? '✓ تم ضبط المقام على الطبيعي (0¢)' : '✓ Reset scale to natural (0¢)');
          window.setTimeout(() => setProtocolNotice(null), 2500);
        }}
        onPanic={handlePanic}
      />

      {/* Global Draggable Floating AI Mic Button (Active on ALL pages & tabs, Portrait & Landscape) */}
      <DraggableFloatingAiMicButton
        isAr={isAr}
        activeBrand={activeBrand}
        keyboardMode={keyboardMode}
        activeQuarterNotes={activeQuarterNotes}
        activeTab={activeTab}
        onApplyMaqam={(quarterNotes, maqamName) => {
          const nextTunings = {} as Record<NoteName, NoteTuning>;
          NOTE_NAMES.forEach((n) => {
            const isTuned = quarterNotes.includes(n);
            nextTunings[n] = {
              note: n,
              nameAr: NOTE_ARABIC_NAMES[n].ar,
              nameEn: n,
              isQuarterTone: isTuned,
              cents: isTuned ? -50 : 0,
            };
          });
          setTunings(nextTunings);
          audioEngine.setTunings(nextTunings);
          const resolvedSmartId = smartModelId || loadSavedSmartModelId();
          sendSmartScaleTuning(nextTunings, resolvedSmartId);
          setProtocolNotice(isAr ? `✓ تم تطبيق مقام ${maqamName}` : `✓ Applied scale ${maqamName}`);
          window.setTimeout(() => setProtocolNotice(null), 2500);
        }}
        onResetTashreeq={() => {
          const resetTunings = {} as Record<NoteName, NoteTuning>;
          NOTE_NAMES.forEach((n) => {
            resetTunings[n] = {
              note: n,
              nameAr: NOTE_ARABIC_NAMES[n].ar,
              nameEn: n,
              isQuarterTone: false,
              cents: 0,
            };
          });
          setTunings(resetTunings);
          audioEngine.setTunings(resetTunings);
          const resolvedSmartId = smartModelId || loadSavedSmartModelId();
          sendSmartScaleTuning(resetTunings, resolvedSmartId);
          setProtocolNotice(isAr ? '✓ تم ضبط المقام على الطبيعي (0¢)' : '✓ Reset scale to natural (0¢)');
          window.setTimeout(() => setProtocolNotice(null), 2500);
        }}
        onPanic={handlePanic}
        onOpenVoiceCopilot={() => setIsVoiceCopilotOpen(true)}
      />

      {/* Offline Pro Version Activation Modal */}
      <ProActivationModal
        isOpen={proModal.open}
        onClose={() => setProModal({ open: false })}
        onActivated={() => setIsPro(true)}
        lockedFeatureLabel={proModal.feature}
        lang={lang}
      />

      {/* Secret Developer Key Generator Modal (5 rapid taps within 3s on signature + PIN 1234) */}
      <DeveloperKeygenModal
        isOpen={devModalOpen}
        onClose={() => setDevModalOpen(false)}
        onActivatedThisDevice={() => setIsPro(true)}
        lang={lang}
      />

      {/* Auto-Protocol Switch Toast */}
      {protocolNotice && (
        <div className="fixed bottom-6 end-6 z-50 bg-[#0B0B0E] text-[#F5D061] px-4 py-2.5 rounded-xl text-xs font-bold shadow-[0_14px_36px_rgba(0,0,0,0.92),0_0_20px_rgba(245,208,97,0.18)] max-w-md">
          {protocolNotice}
        </div>
      )}

      {/* 3-Line Model-Aware Quick Setup Guide Modal (? Setup Guide) */}
      {isConnectionGuideOpen && (() => {
        const setupGuide = getSmartModelSetupGuide(smartModelId, isAr);
        const lineIcons = [
          <Cpu key="cpu" className="w-4 h-4 text-[#7DD3FC] shrink-0 mt-0.5" />,
          <Usb key="usb" className="w-4 h-4 text-[#38BDF8] shrink-0 mt-0.5" />,
          <Bluetooth key="ble" className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />,
        ];
        return (
          <div className="fixed inset-0 z-50 bg-black/88 flex items-center justify-center p-3">
            <div className="bg-[#09090D] rounded-2xl p-4 sm:p-5 max-w-lg w-full space-y-3.5 shadow-[0_24px_64px_rgba(0,0,0,0.96),0_0_24px_rgba(245,208,97,0.12),inset_0_1px_0_rgba(255,255,255,0.06)]">
              <div className="flex items-center justify-between pb-2">
                <h3 className="font-black text-[#F5D061] text-sm sm:text-base flex items-center gap-2">
                  <HelpCircle className="w-4 h-4 text-[#F5D061] shrink-0" />
                  <span>{setupGuide.title}</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setIsConnectionGuideOpen(false)}
                  className="text-neutral-400 hover:text-white p-1"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-2.5 text-xs leading-relaxed">
                {setupGuide.lines.map((line, idx) => (
                  <div
                    key={idx}
                    className="bg-[#050507] rounded-xl p-3 flex items-start gap-2.5 shadow-[inset_0_2px_8px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.04)]"
                  >
                    {lineIcons[idx]}
                    <div>
                      <div className="font-black text-[#F5D061]">{line.title}</div>
                      <p className="text-neutral-200 mt-0.5">{line.detail}</p>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsConnectionGuideOpen(false)}
                  className="px-4 py-2 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-xs"
                >
                  {isAr ? 'فهمت · إغلاق' : 'Got It · Close'}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Auto-Update Alert Modal with Live Progress Bar */}
      <AutoUpdateModal
        state={autoUpdateState}
        lang={lang}
        onUpdateNow={() => void appAutoUpdater.applyUpdateNow()}
        onLater={() => appAutoUpdater.dismissForLater()}
      />

      {/* Smart Floating PiP Window (Auto-Bass & Karaoke) */}
      <FloatingPipWindow
        lang={lang}
        showBass={showBassPip}
        showKaraoke={showKaraokePip}
        bassState={bassState}
        karaokeStatus={karaokeStatus}
        karaokeActionsRef={karaokeActionsRef}
        isMinimized={isPipMinimized}
        onToggleMinimize={setIsPipMinimized}
        onClosePip={handleCloseFloatingPip}
        onOpenBassPage={() => setActiveTab('bass')}
        onOpenKaraokePage={() => setActiveTab('karaoke')}
      />

      {/* Offline connectivity badge */}
      <OfflineIndicator lang={lang} />

    </div>
  );
}
