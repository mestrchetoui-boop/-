import React, { useState, useRef, useEffect } from 'react';
import {
  LayoutGrid,
  Sliders,
  Settings,
  ShieldAlert,
  FolderCog,
  Lock,
  Crown,
  Palette,
  ChevronUp,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Sparkles,
  Maximize2,
  Minimize2,
  MoveHorizontal,
  Wind,
  Mic,
  Activity,
  Volume2,
  VolumeX,
  Bot,
} from 'lucide-react';
import { UiThemeId, UI_THEME_PRESETS } from '../data/uiThemes';
import { KeyboardEngineMode } from '../services/korgExtraMidi';
import { YamahaModelId } from '../services/yamahaMidi';
import { SMART_MODELS, SmartModelId } from '../services/protocolRouter';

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

interface HeaderProps {
  activeTab: AppTabId;
  setActiveTab: (tab: AppTabId) => void;
  lang: 'ar' | 'en';
  setLang: (lang: 'ar' | 'en') => void;
  onPanic: () => void;
  onOpenUiSettings: () => void;
  onSignatureTap: () => void;
  onOpenPro: () => void;
  themeId: UiThemeId;
  isMidiConnected: boolean;
  selectedOutputName: string;
  isPro: boolean;
  activeBrand: 'korg' | 'yamaha';
  onSelectBrand: (brand: 'korg' | 'yamaha') => void;
  keyboardMode: KeyboardEngineMode;
  onChangeKeyboardMode: (mode: KeyboardEngineMode) => void;
  yamahaModel: YamahaModelId;
  onChangeYamahaModel: (model: YamahaModelId) => void;
  smartModelId: SmartModelId;
  onChangeSmartModel: (modelId: SmartModelId) => void;
  onOpenSetupGuide?: () => void;
  isFullscreen?: boolean;
  onToggleFullscreen?: () => void;
  hasAppUpdate?: boolean;
  onOpenAppUpdate?: () => void;
  tapticEnabled?: boolean;
  onToggleTaptic?: () => void;
  midiPulseActive?: boolean;
  midiPulseDir?: 'tx' | 'rx';
  onOpenAiAssistant?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  activeTab,
  setActiveTab,
  lang,
  setLang,
  onPanic,
  onOpenUiSettings,
  onSignatureTap,
  onOpenPro,
  themeId,
  isMidiConnected,
  selectedOutputName,
  isPro,
  activeBrand,
  onSelectBrand,
  keyboardMode,
  onChangeKeyboardMode,
  yamahaModel,
  onChangeYamahaModel,
  smartModelId,
  onChangeSmartModel,
  onOpenSetupGuide,
  isFullscreen = false,
  onToggleFullscreen,
  hasAppUpdate = false,
  onOpenAppUpdate,
  tapticEnabled = true,
  onToggleTaptic,
  midiPulseActive = false,
  midiPulseDir = 'tx',
  onOpenAiAssistant,
}) => {
  const isAr = lang === 'ar';
  const theme = UI_THEME_PRESETS[themeId] || UI_THEME_PRESETS.gold;

  const [isNavExpanded, setIsNavExpanded] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('korg_header_nav_expanded');
      return saved === 'false' ? false : true;
    } catch {
      return true;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('korg_header_nav_expanded', String(isNavExpanded));
    } catch {}
  }, [isNavExpanded]);

  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const navScrollRef = useRef<HTMLDivElement | null>(null);
  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const updateNavScrollHints = () => {
    const el = navScrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    setCanScrollLeft(el.scrollLeft > 6);
    setCanScrollRight(maxScroll - el.scrollLeft > 6);
  };

  useEffect(() => {
    updateNavScrollHints();
    const timer = window.setTimeout(updateNavScrollHints, 60);
    window.addEventListener('resize', updateNavScrollHints);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('resize', updateNavScrollHints);
    };
  }, [lang, isNavExpanded]);

  const scrollTabsBy = (delta: number) => {
    const el = navScrollRef.current;
    if (!el) return;
    el.scrollBy({ left: delta, behavior: 'smooth' });
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    if ((e.target as HTMLElement)?.closest?.('.nav-tabs-scroll')) {
      touchStartRef.current = null;
      return;
    }
    if (e.touches.length !== 1) return;
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current || e.changedTouches.length === 0) return;
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;

    if (Math.abs(dy) >= 22 && Math.abs(dy) > Math.abs(dx) * 1.25) {
      if (dy < 0) {
        setIsNavExpanded(false);
      } else {
        setIsNavExpanded(true);
      }
    }
  };

  const navItems: Array<{
    id: string;
    labelAr: string;
    labelEn: string;
    icon: React.ReactNode;
    isActive: boolean;
    onClick: () => void;
    badge?: React.ReactNode;
    tooltip?: string;
  }> = [
    {
      id: 'stage',
      labelAr: 'شاشة المسرح',
      labelEn: 'Stage (Arbec)',
      icon: <LayoutGrid className="w-5 h-5" />,
      isActive: activeTab === 'stage',
      onClick: () => setActiveTab('stage'),
    },
    {
      id: 'tashreeq',
      labelAr: 'تشريق المقامات',
      labelEn: 'Scale Tuning',
      icon: <Sliders className="w-5 h-5" />,
      isActive: activeTab === 'tashreeq',
      onClick: () => setActiveTab('tashreeq'),
    },
    {
      id: 'pitch',
      labelAr: 'بيتش (Pitch)',
      labelEn: 'Pitch (بيتش)',
      icon: <MoveHorizontal className="w-5 h-5 text-[#7DD3FC]" />,
      isActive: activeTab === 'pitch',
      onClick: () => setActiveTab('pitch'),
    },
    {
      id: 'karaoke',
      labelAr: 'كاريوكي (Karaoke)',
      labelEn: 'Karaoke',
      icon: <Mic className="w-5 h-5 text-[#E2E8F0]" />,
      isActive: activeTab === 'karaoke',
      onClick: () => setActiveTab('karaoke'),
    },
    {
      id: 'bass',
      labelAr: 'عازف الباز (Auto-Bass)',
      labelEn: 'Auto-Bass',
      icon: <Activity className="w-5 h-5 text-[#38BDF8]" />,
      isActive: activeTab === 'bass',
      onClick: () => setActiveTab('bass'),
    },
    {
      id: 'breath',
      labelAr: 'نفخ بالميكرو',
      labelEn: 'Breath (نفخ)',
      icon: <Wind className="w-5 h-5 text-[#38BDF8]" />,
      isActive: activeTab === 'breath',
      onClick: () => setActiveTab('breath'),
    },
    {
      id: 'effects',
      labelAr: 'الماسترينغ (MAXX EQ)',
      labelEn: 'MAXX EQ & Audio',
      icon: <Sparkles className="w-5 h-5 text-[#BAE6FD]" />,
      isActive: activeTab === 'effects',
      onClick: () => setActiveTab('effects'),
    },
    {
      id: 'ai_copilot',
      labelAr: 'المساعد الذكي (AI Copilot)',
      labelEn: 'AI Copilot Page',
      icon: <Bot className="w-5 h-5 text-[#38BDF8]" />,
      isActive: activeTab === 'ai_copilot',
      onClick: () => setActiveTab('ai_copilot'),
    },
    {
      id: 'pa_manager',
      labelAr: 'إدارة السيتات',
      labelEn: 'Set Manager',
      icon: <FolderCog className="w-5 h-5" />,
      isActive: activeTab === 'pa_manager',
      onClick: () => setActiveTab('pa_manager'),
      badge: !isPro ? (
        <span className="absolute -top-1 -end-1 inline-flex items-center gap-0.5 px-1 py-0.5 rounded-full bg-[#050507] text-[#BAE6FD] text-[8px] font-black leading-none shadow-[0_0_10px_rgba(56,189,248,0.4)]">
          <Lock className="w-2 h-2" />
          PRO
        </span>
      ) : undefined,
    },
    {
      id: 'theme',
      labelAr: 'تخصيص الواجهة',
      labelEn: 'Theme UI',
      icon: <Palette className={`w-5 h-5 ${theme.accentText}`} />,
      isActive: false,
      onClick: onOpenUiSettings,
    },
    {
      id: 'settings',
      labelAr: 'إعدادات MIDI',
      labelEn: 'MIDI Setup',
      icon: <Settings className="w-5 h-5" />,
      isActive: activeTab === 'settings',
      onClick: () => setActiveTab('settings'),
      tooltip: isMidiConnected ? selectedOutputName : undefined,
      badge: (
        <span
          className={`absolute top-0.5 end-0.5 w-2.5 h-2.5 rounded-full ${
            isMidiConnected
              ? 'bg-emerald-400 shadow-[0_0_8px_rgba(16,185,129,0.95)]'
              : 'bg-neutral-500'
          }`}
        />
      ),
    },
  ];

  return (
    <header
      dir="ltr"
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onContextMenu={(e) => e.preventDefault()}
      className="w-full bg-gradient-to-b from-[#09090D] to-[#050507] relative z-40 select-none touch-pan-y shadow-[0_10px_28px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)]"
    >
      {/* Row 1: Model Selector + Mode Switcher -> Centered Gold Brand & PRO -> Action Controls */}
      <div dir="ltr" className="w-full px-1.5 sm:px-2.5 py-1.5 flex flex-col items-center gap-1.5">
        {/* Top Row: Model Selector (KORG Pa3X / Pa600) + ? button + [KORG PA | Synth | YAMAHA] */}
        <div dir="ltr" className="w-full flex flex-wrap items-center justify-center gap-1.5 min-w-0">
          {/* Unified Smart Model Selector + Quick ? Setup Guide */}
          <div dir="ltr" className="inline-flex items-center gap-1 shrink-0">
            <select
              value={smartModelId}
              onChange={(e) => {
                const nextId = e.target.value as SmartModelId;
                onChangeSmartModel(nextId);
              }}
              aria-label={isAr ? 'اختيار موديل الأورج (المبدل الذكي)' : 'Keyboard Model Auto-Protocol Switcher'}
              className="px-2.5 py-1 rounded-xl bg-[#0D0E13] shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_4px_12px_rgba(0,0,0,0.7)] text-white text-[11px] font-mono font-bold outline-none transition-all cursor-pointer max-w-[155px] sm:max-w-[210px]"
            >
              <optgroup label="── KORG PA Series ──" className="bg-[#0B0B0E] text-[#F5D061]">
                {SMART_MODELS.filter((m) => m.category === 'korg_pa').map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0B0B0E] text-white">
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="── Yamaha Oriental & Arranger ──" className="bg-[#0B0B0E] text-[#38BDF8]">
                {SMART_MODELS.filter((m) => m.category === 'yamaha').map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0B0B0E] text-white">
                    {m.label}
                  </option>
                ))}
              </optgroup>
              <optgroup label="── Synthesizers (MTS + PB) ──" className="bg-[#0B0B0E] text-emerald-400">
                {SMART_MODELS.filter((m) => m.category === 'synth').map((m) => (
                  <option key={m.id} value={m.id} className="bg-[#0B0B0E] text-white">
                    {m.label}
                  </option>
                ))}
              </optgroup>
            </select>

            {onOpenSetupGuide && (
              <button
                type="button"
                onClick={onOpenSetupGuide}
                aria-label={isAr ? 'دليل الربط السريع' : 'Setup Guide'}
                title={isAr ? 'دليل الربط السريع حسب الموديل (? Setup Guide)' : 'Quick Setup Guide (?)'}
                className="w-6 h-6 rounded-full bg-[#0D0E13] hover:bg-[#14161E] shadow-[inset_0_1px_0_rgba(245,208,97,0.2),0_4px_10px_rgba(0,0,0,0.75)] text-[#F5D061] font-black text-[11px] inline-flex items-center justify-center transition-all active:scale-95 shrink-0"
              >
                ?
              </button>
            )}
          </div>

          <div
            dir="ltr"
            className="inline-flex items-center rounded-xl bg-[#0A0B0F] shadow-[inset_0_2px_6px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(255,255,255,0.05)] p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                onSelectBrand('korg');
                onChangeKeyboardMode('pa_series');
                if (!smartModelId.startsWith('korg_')) {
                  onChangeSmartModel('korg_pa600');
                }
              }}
              aria-pressed={activeBrand === 'korg' && keyboardMode === 'pa_series'}
              className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] sm:text-[11px] font-mono font-black tracking-wide transition-all active-press flex items-center gap-1.5 whitespace-nowrap ${
                activeBrand === 'korg' && keyboardMode === 'pa_series'
                  ? 'hardware-keycap-gold text-[#0B0D12] shadow-[0_0_12px_rgba(245,208,97,0.35)]'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="KORG PA Arranger Mode (Universal Scale SysEx + Ch 16 Performance & Style)"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeBrand === 'korg' && keyboardMode === 'pa_series'
                    ? 'bg-emerald-500 shadow-[0_0_6px_#10B981]'
                    : 'bg-slate-600'
                }`}
              />
              <span>KORG PA</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectBrand('korg');
                onChangeKeyboardMode('kronos');
                if (!smartModelId.startsWith('synth_')) {
                  onChangeSmartModel('synth_kronos');
                }
              }}
              aria-pressed={activeBrand === 'korg' && keyboardMode === 'kronos'}
              className={`px-2 py-1 rounded-lg text-[10px] sm:text-[11px] font-mono font-black tracking-wide transition-all active-press flex items-center gap-1 whitespace-nowrap ${
                activeBrand === 'korg' && keyboardMode === 'kronos'
                  ? 'crystal-sapphire-jewel-active text-[#030508] shadow-[0_0_16px_rgba(56,189,248,0.65)]'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Synthesizer Mode (MTS Real-Time SysEx + Pitch Bend & Bank+PC Ch1)"
            >
              <span>Synth</span>
            </button>

            <button
              type="button"
              onClick={() => {
                onSelectBrand('yamaha');
                onChangeKeyboardMode('pa_series');
                if (!smartModelId.startsWith('yamaha_')) {
                  const mappedId =
                    yamahaModel === 'genos'
                      ? 'yamaha_genos'
                      : yamahaModel === 'psr_sx'
                      ? 'yamaha_psr_sx'
                      : yamahaModel === 'psr_or700_a3000'
                      ? 'yamaha_psr_a3000'
                      : 'yamaha_psr_a5000';
                  onChangeSmartModel(mappedId);
                }
              }}
              aria-pressed={activeBrand === 'yamaha'}
              className={`px-2 sm:px-2.5 py-1 rounded-lg text-[10px] sm:text-[11px] font-mono font-black tracking-wide transition-all active-press flex items-center gap-1.5 whitespace-nowrap ${
                activeBrand === 'yamaha'
                  ? 'hardware-keycap-gold text-[#0B0D12] shadow-[0_0_12px_rgba(245,208,97,0.35)]'
                  : 'text-slate-400 hover:text-white'
              }`}
              title="Yamaha Oriental & Arranger Mode (Yamaha Scale Tune SysEx & XG Banks)"
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeBrand === 'yamaha'
                    ? 'bg-emerald-500 shadow-[0_0_6px_#10B981]'
                    : 'bg-slate-600'
                }`}
              />
              <span>YAMAHA</span>
            </button>
          </div>
        </div>

        {/* Middle Row: Centered Solid Gold App Name / WAEL CHETOUI + Gold PRO Button */}
        <div dir="ltr" className="w-full flex flex-wrap items-center justify-center gap-2.5 text-center py-0.5">
          <div className="flex flex-col items-center justify-center text-center">
            <h1
              style={{ color: '#F5D061', fontSize: '16px', fontWeight: 800, lineHeight: 1.3 }}
              className="header-brand-gold whitespace-nowrap"
            >
              Korg &amp; Yamaha Pro
            </h1>
            <button
              type="button"
              onClick={onSignatureTap}
              onContextMenu={(e) => e.preventDefault()}
              style={{ color: '#D4AF37', fontSize: '11px', letterSpacing: '2px', fontWeight: 700, lineHeight: 1.25 }}
              className="header-dev-gold uppercase select-none touch-manipulation cursor-default whitespace-nowrap mt-0.5"
            >
              WAEL CHETOUI
            </button>
          </div>

          {isPro ? (
            <span className="px-2.5 py-1 rounded-lg hardware-keycap-gold-active text-[#0B0D12] text-[10px] font-black tracking-wider inline-flex items-center gap-1 shrink-0 leading-none shadow-[0_0_12px_rgba(245,208,97,0.35)]">
              <Crown className="w-3 h-3 text-[#0B0D12]" />
              PRO
            </span>
          ) : (
            <button
              type="button"
              onClick={onOpenPro}
              className="px-2.5 py-1 rounded-lg hardware-keycap-gold text-[#0B0D12] text-[10px] font-black inline-flex items-center gap-1 transition-all shrink-0 leading-none shadow-[0_0_10px_rgba(245,208,97,0.28)] hover:brightness-105"
            >
              <Lock className="w-3 h-3 text-[#0B0D12]" />
              <span>{isAr ? 'تفعيل PRO' : 'PRO'}</span>
            </button>
          )}
        </div>

        {/* Bottom Action Row: Language (عربي/EN) / PANIC / Update / Fullscreen / Sound + MIDI Pulse LED */}
        <div dir="ltr" className="w-full flex flex-wrap items-center justify-center gap-1.5">
          <button
            type="button"
            onClick={() => setLang(lang === 'ar' ? 'en' : 'ar')}
            className="px-2.5 py-1 text-[11px] font-bold text-white crystal-sapphire-jewel hover:brightness-110 rounded-lg transition-all active:scale-95 whitespace-nowrap"
            title="Switch Language / تغيير اللغة"
          >
            {lang === 'ar' ? 'EN' : 'عربي'}
          </button>

          <button
            type="button"
            onClick={onPanic}
            className="flex items-center gap-1 px-2.5 py-1 text-[11px] font-black text-white crystal-ruby-jewel hover:brightness-110 rounded-lg transition-all active:scale-95 whitespace-nowrap"
            title={isAr ? 'كتم فوري لجميع الأصوات (Panic)' : 'Mute all sounds immediately (Panic)'}
          >
            <ShieldAlert className="w-3.5 h-3.5 text-rose-100" />
            <span>PANIC</span>
          </button>

          {onOpenAppUpdate && (
            <button
              type="button"
              onClick={onOpenAppUpdate}
              className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-black rounded-lg transition-all active:scale-95 whitespace-nowrap cursor-pointer ${
                hasAppUpdate
                  ? 'bg-gradient-to-r from-rose-600 via-[#0EA5E9] to-[#38BDF8] text-[#FFFFFF] shadow-[0_0_16px_rgba(244,63,94,0.72),inset_0_1px_0_rgba(255,255,255,0.45)] animate-pulse'
                  : 'crystal-emerald-jewel text-white hover:brightness-110'
              }`}
              title={
                hasAppUpdate
                  ? isAr
                    ? 'تحديث جديد متوفر — اضغط للتنزيل الآن'
                    : 'Update available — tap to install now'
                  : isAr
                  ? 'فحص التحديثات يدوياً'
                  : 'Check for updates'
              }
            >
              <span className="drop-shadow-[0_1px_2px_rgba(0,0,0,0.85)]">
                {hasAppUpdate
                  ? isAr
                    ? '🔴 تحديث جديد متوفر'
                    : '🔴 Update Available'
                  : isAr
                  ? '🔄 تحديث'
                  : '🔄 Update'}
              </span>
            </button>
          )}

          {onToggleFullscreen && (
            <button
              type="button"
              onClick={onToggleFullscreen}
              className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all active:scale-95 whitespace-nowrap ${
                isFullscreen
                  ? 'crystal-sapphire-jewel-active text-white'
                  : 'crystal-orange-jewel text-white hover:brightness-110'
              }`}
              title={isAr ? 'تثبيت ملء الشاشة وإخفاء شريط المتصفح' : 'Lock Fullscreen Mode'}
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
              <span>{isFullscreen ? (isAr ? 'خروج' : 'EXIT') : (isAr ? 'تكبير' : 'FULL')}</span>
            </button>
          )}

          {onToggleTaptic && (
            <button
              type="button"
              onClick={onToggleTaptic}
              className={`flex items-center gap-1 px-2.5 py-1 text-[11px] font-bold rounded-lg transition-all active:scale-95 whitespace-nowrap ${
                tapticEnabled
                  ? 'crystal-cyan-jewel text-white hover:brightness-110'
                  : 'bg-[#0D0E13] text-slate-400 hover:text-white'
              }`}
              title={isAr ? 'تفعيل أو كتم صوت نقرات الواجهة' : 'Toggle UI click sound'}
            >
              {tapticEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{isAr ? 'الصوت' : 'SFX'}</span>
            </button>
          )}

          {/* AI Assistant Quick Modal Button */}
          {onOpenAiAssistant && (
            <button
              type="button"
              onClick={onOpenAiAssistant}
              className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-gradient-to-r from-[#0E2A47] via-[#153E75] to-[#0E2A47] hover:brightness-110 border border-[#38BDF8]/40 text-[#BAE6FD] font-black text-[11px] shadow-[0_0_12px_rgba(56,189,248,0.3)] transition-all active:scale-95 whitespace-nowrap cursor-pointer"
              title={isAr ? 'المساعد الذكي (حل المشاكل والشراء والتفعيل)' : 'AI Assistant (Troubleshooting & Activation)'}
            >
              <Bot className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>{isAr ? 'مساعد AI' : 'AI Help'}</span>
            </button>
          )}

          {/* Live MIDI TX/RX Pulse LED */}
          <div
            dir="ltr"
            title={
              isAr
                ? `مؤشر نبض الـ MIDI المباشر (${midiPulseDir.toUpperCase()})`
                : `Live MIDI Activity Pulse (${midiPulseDir.toUpperCase()})`
            }
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg transition-all duration-75 ${
              midiPulseActive
                ? 'bg-[#082F49]/90 shadow-[0_0_14px_rgba(56,189,248,0.6),inset_0_1px_0_rgba(186,230,253,0.25)]'
                : 'bg-[#0D0E13] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full transition-transform duration-75 ${
                midiPulseActive
                  ? midiPulseDir === 'rx'
                    ? 'bg-emerald-400 shadow-[0_0_8px_#34D399] scale-125'
                    : 'bg-[#38BDF8] shadow-[0_0_8px_#38BDF8] scale-125'
                  : 'bg-slate-600'
              }`}
            />
            <span
              className={`text-[10px] font-mono font-black tracking-wider ${
                midiPulseActive ? 'text-[#BAE6FD]' : 'text-slate-400'
              }`}
            >
              MIDI
            </span>
          </div>
        </div>
      </div>

      {/* Row 2: Collapsible Horizontal-Scroll Navigation Drawer */}
      <div
        dir="ltr"
        aria-hidden={!isNavExpanded}
        className={`w-full bg-[#050507] transition-all duration-200 ease-out will-change-[max-height,transform,opacity] ${
          isNavExpanded
            ? 'max-h-[84px] opacity-100 translate-y-0 overflow-visible'
            : 'max-h-0 opacity-0 -translate-y-3 pointer-events-none overflow-hidden'
        }`}
      >
        <nav
          dir="ltr"
          aria-label={isAr ? 'القائمة الرئيسية' : 'Main Navigation'}
          className="relative w-full"
        >
          {canScrollLeft && (
            <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-10 bg-gradient-to-r from-[#050507] via-[#050507]/80 to-transparent flex items-center justify-start pl-1">
              <button
                type="button"
                onClick={() => scrollTabsBy(-180)}
                aria-label="Scroll tabs left"
                className="pointer-events-auto w-6 h-6 rounded-full bg-[#0D0E13]/95 text-[#F5D061] flex items-center justify-center shadow-[0_4px_12px_rgba(0,0,0,0.85),inset_0_1px_0_rgba(245,208,97,0.2)] active:scale-90"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div
            ref={navScrollRef}
            dir="ltr"
            onScroll={updateNavScrollHints}
            className="nav-tabs-scroll flex flex-nowrap gap-2 py-2 pl-2 pr-10 w-full items-center"
          >
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                tabIndex={isNavExpanded ? 0 : -1}
                onClick={item.onClick}
                title={item.tooltip || (isAr ? item.labelAr : item.labelEn)}
                className={`px-3 py-1.5 rounded-lg whitespace-nowrap flex items-center gap-1.5 shrink-0 transition-all active:scale-95 focus:outline-none relative ${
                  item.isActive
                    ? 'crystal-sapphire-jewel-active text-white font-extrabold'
                    : 'bg-[#0D0E13] text-slate-200 hover:text-white hover:bg-[#14161E] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_4px_12px_rgba(0,0,0,0.7)]'
                }`}
              >
                <span className="w-4 h-4 shrink-0 flex items-center justify-center">
                  {item.icon}
                </span>
                <span className="text-xs font-bold">
                  {isAr ? item.labelAr : item.labelEn}
                </span>
                {item.badge}
              </button>
            ))}
          </div>

          {canScrollRight && (
            <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-11 bg-gradient-to-l from-[#050507] via-[#050507]/80 to-transparent flex items-center justify-end pr-1">
              <button
                type="button"
                onClick={() => scrollTabsBy(180)}
                aria-label="Scroll tabs right"
                className="pointer-events-auto w-6 h-6 rounded-full bg-[#0D0E13]/95 text-[#F5D061] flex items-center justify-center shadow-[0_0_12px_rgba(245,208,97,0.28),inset_0_1px_0_rgba(245,208,97,0.22)] active:scale-90"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </nav>
      </div>

      {/* Centered Sleek Pull-Tab Handle (Tap or Swipe Up/Down) */}
      <div className="w-full flex items-center justify-center bg-[#050507]">
        <button
          type="button"
          onClick={() => setIsNavExpanded((prev) => !prev)}
          onTouchStart={handleTouchStart}
          onTouchEnd={handleTouchEnd}
          aria-expanded={isNavExpanded}
          aria-label={
            isNavExpanded
              ? isAr
                ? 'إخفاء شريط الأيقونات'
                : 'Collapse navigation icons'
              : isAr
                ? 'إظهار شريط الأيقونات'
                : 'Expand navigation icons'
          }
          title={
            isNavExpanded
              ? isAr
                ? 'اضغط أو اسحب للأعلى لإخفاء القائمة'
                : 'Tap or swipe up to hide menu'
              : isAr
                ? 'اضغط أو اسحب للأسفل لإظهار القائمة'
                : 'Tap or swipe down to show menu'
          }
          className="touch-pan-y group flex items-center justify-center gap-1.5 px-6 py-0.5 my-[2px] rounded-full bg-[#0D0E13] hover:bg-[#14161E] shadow-[inset_0_1px_0_rgba(255,255,255,0.07),0_3px_10px_rgba(0,0,0,0.8)] transition-all active:scale-95 cursor-pointer select-none"
        >
          <span className="w-7 h-1 rounded-full bg-slate-500/70 group-hover:bg-slate-300 transition-colors" />
          {isNavExpanded ? (
            <ChevronUp className={`w-3.5 h-3.5 ${theme.accentText} transition-transform`} />
          ) : (
            <ChevronDown className={`w-3.5 h-3.5 ${theme.accentText} transition-transform`} />
          )}
        </button>
      </div>
    </header>
  );
};
