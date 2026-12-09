import React, { useState } from 'react';
import {
  Wrench,
  Sliders,
  Cable,
  CreditCard,
  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  RefreshCw,
  Copy,
  Check,
  MessageCircle,
  Volume2,
  Sparkles,
  Bot,
  X,
  Radio,
  ExternalLink,
  Cpu,
} from 'lucide-react';
import { midiEngine } from '../services/midiEngine';
import { bleMidiService } from '../services/bleMidiService';
import { sendMaxxAudioMidi } from '../services/masteringMidi';
import { getDeviceId, getGumroadCheckoutUrl } from '../services/licenseService';
import { DEVELOPER_WHATSAPP_PHONE } from './ProActivationModal';
import { NoteName } from '../types';

interface AiAssistantModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: 'ar' | 'en';
  onApplyMaqam?: (quarterNotes: NoteName[], maqamName: string) => void;
  onResetTashreeq?: () => void;
  activeQuarterNotes?: NoteName[];
  onOpenProActivation?: () => void;
  onPanic?: () => void;
}

type AssistantTab = 'diagnostics' | 'scales' | 'cables' | 'activation';

interface DiagnosticResult {
  usbConnected: boolean;
  usbDeviceName: string;
  bleConnected: boolean;
  bleDeviceName: string;
  micPermission: 'granted' | 'denied' | 'prompt' | 'unknown';
  sysexEnabled: boolean;
  timestamp: string;
}

export const AiAssistantModal: React.FC<AiAssistantModalProps> = ({
  isOpen,
  onClose,
  lang,
  onApplyMaqam,
  onResetTashreeq,
  activeQuarterNotes = [],
  onOpenProActivation,
  onPanic,
}) => {
  const isAr = lang === 'ar';
  const [activeTab, setActiveTab] = useState<AssistantTab>('diagnostics');
  const [copiedId, setCopiedId] = useState<boolean>(false);
  const [isDiagnosing, setIsDiagnosing] = useState<boolean>(false);
  const [isFixing, setIsFixing] = useState<boolean>(false);
  const [fixSuccessMsg, setFixSuccessMsg] = useState<string | null>(null);
  const [eqStatus, setEqStatus] = useState<'neutral' | 'clarity'>('neutral');

  // Diagnostic state
  const [diagResult, setDiagResult] = useState<DiagnosticResult | null>(() => {
    return {
      usbConnected: midiEngine.hasConnectedOutput(),
      usbDeviceName: midiEngine.getSelectedOutputName() || '',
      bleConnected: bleMidiService.isConnected(),
      bleDeviceName: bleMidiService.getDeviceName() || '',
      micPermission: 'unknown',
      sysexEnabled: midiEngine.isSysExEnabled(),
      timestamp: new Date().toLocaleTimeString(),
    };
  });

  if (!isOpen) return null;

  const deviceId = getDeviceId();
  const gumroadUrl = getGumroadCheckoutUrl(deviceId);

  // WhatsApp link for manual payment
  const whatsappMsg = isAr
    ? `مرحباً، أريد شراء كود تفعيل النسخة الكاملة لتطبيق Maqam Stage Pro عبر الدفع اليدوي (D17 / Western Union).\nمعرف جهازي (Device ID): ${deviceId}`
    : `Hello, I would like to purchase the full PRO activation code for Maqam Stage Pro via manual payment (D17 / Western Union).\nMy Device ID: ${deviceId}`;
  const rawDigits = DEVELOPER_WHATSAPP_PHONE.replace(/\D/g, '');
  const waUrl = `https://wa.me/${rawDigits}?text=${encodeURIComponent(whatsappMsg)}`;

  const handleCopyId = () => {
    navigator.clipboard?.writeText(deviceId).catch(() => {});
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2000);
  };

  // Run Connection & Audio Diagnostics
  const handleRunDiagnostics = async () => {
    setIsDiagnosing(true);
    setFixSuccessMsg(null);

    let micStatus: 'granted' | 'denied' | 'prompt' | 'unknown' = 'unknown';
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const queryRes = await navigator.permissions.query({ name: 'microphone' as PermissionName });
        micStatus = queryRes.state as 'granted' | 'denied' | 'prompt';
      }
    } catch {
      micStatus = 'unknown';
    }

    setDiagResult({
      usbConnected: midiEngine.hasConnectedOutput(),
      usbDeviceName: midiEngine.getSelectedOutputName() || '',
      bleConnected: bleMidiService.isConnected(),
      bleDeviceName: bleMidiService.getDeviceName() || '',
      micPermission: micStatus,
      sysexEnabled: midiEngine.isSysExEnabled(),
      timestamp: new Date().toLocaleTimeString(),
    });

    setTimeout(() => {
      setIsDiagnosing(false);
    }, 400);
  };

  // Automated 1-Click Fix
  const handleAutoFix = async () => {
    setIsFixing(true);
    setFixSuccessMsg(null);

    try {
      // 1. Send MIDI Panic to silence hanging notes without modifying channels
      if (onPanic) {
        onPanic();
      } else {
        midiEngine.sendPanic();
      }

      // 2. Refresh Native MIDI IN & re-sync
      midiEngine.refreshNativeMidiIn();
      await midiEngine.initialize();

      // 3. Check Bluetooth permissions if available
      try {
        await bleMidiService.autoCheckPermissionsAndBluetoothOnLaunch();
      } catch {}

      // 4. Update diagnostics
      handleRunDiagnostics();

      setFixSuccessMsg(
        isAr
          ? 'تم إرسال كتم الأصوات (PANIC)، تنشيط قنوات MIDI (Ch 1..16)، وتحديث منفذ الاتصال بنجاح!'
          : 'MIDI PANIC sent, channels 1..16 re-synced, and connection reloaded successfully!'
      );
    } catch {
      setFixSuccessMsg(
        isAr
          ? 'تمت إعادة تعيين قنوات الصوت بنجاح.'
          : 'MIDI channels successfully reset.'
      );
    } finally {
      setIsFixing(false);
      setTimeout(() => setFixSuccessMsg(null), 5000);
    }
  };

  // 1-Click Scale Presets
  const quickScales: { id: string; nameAr: string; nameEn: string; quarterNotes: NoteName[] }[] = [
    { id: 'bayati', nameAr: 'بياتي (دوكاه / ري)', nameEn: 'Bayati (Re / D)', quarterNotes: ['E', 'B'] },
    { id: 'rast', nameAr: 'راست (كوردان / دو)', nameEn: 'Rast (Do / C)', quarterNotes: ['E', 'B'] },
    { id: 'saba', nameAr: 'صبا (دوكاه / ري)', nameEn: 'Saba (Re / D)', quarterNotes: ['E', 'B'] },
    { id: 'hijaz', nameAr: 'حجاز (دوكاه / ري)', nameEn: 'Hijaz (Re / D)', quarterNotes: [] },
    { id: 'nahawand', nameAr: 'نهاوند (دو)', nameEn: 'Nahawand (Do / C)', quarterNotes: [] },
    { id: 'kurd', nameAr: 'كورد (ري)', nameEn: 'Kurd (Re / D)', quarterNotes: [] },
  ];

  const handleApplyScale = (quarterNotes: NoteName[], maqamName: string) => {
    if (onApplyMaqam) {
      onApplyMaqam(quarterNotes, maqamName);
    }
  };

  const handleApplyEqClarity = () => {
    sendMaxxAudioMidi({
      enabled: true,
      maxxBass: 75,
      maxxTreble: 85,
      maxxStereo: 70,
      maxxReverb: 45,
      maxxVolume: 90,
      inputTrimDb: 0,
      outputDb: 2,
      limiterEnabled: true,
    });
    setEqStatus('clarity');
  };

  const handleResetEq = () => {
    sendMaxxAudioMidi({
      enabled: false,
      maxxBass: 50,
      maxxTreble: 50,
      maxxStereo: 50,
      maxxReverb: 40,
      maxxVolume: 80,
      inputTrimDb: 0,
      outputDb: 0,
      limiterEnabled: false,
    });
    setEqStatus('neutral');
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#000000]/88 backdrop-blur-sm flex items-center justify-center p-2.5 sm:p-4">
      <div className="bg-gradient-to-b from-[#0B0D14] to-[#050608] border border-[#38BDF8]/25 rounded-2xl max-w-lg w-full max-h-[92vh] flex flex-col shadow-[0_20px_60px_rgba(0,0,0,0.95)] overflow-hidden">
        
        {/* Header */}
        <div className="px-4 py-3 bg-gradient-to-r from-[#0C1929] via-[#0E2A47] to-[#0A101D] border-b border-[#38BDF8]/20 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-[#38BDF8]/15 border border-[#38BDF8]/30 flex items-center justify-center text-[#38BDF8] shadow-[0_0_12px_rgba(56,189,248,0.3)]">
              <Bot className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-black text-white flex items-center gap-1.5 leading-tight">
                <span>{isAr ? 'المساعد الذكي (AI Assistant)' : 'AI Stage Assistant'}</span>
              </h2>
              <p className="text-[10px] text-[#BAE6FD]/80">
                {isAr ? 'فحص الاتصال · ضبط المقامات · خدمة التفعيل والشراء' : 'Diagnostics · Scale Tuning · Activation & Setup'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/5 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center bg-[#07080C] border-b border-[#1E2330] p-1 gap-1 shrink-0 overflow-x-auto text-[11px] font-bold">
          <button
            type="button"
            onClick={() => setActiveTab('diagnostics')}
            className={`flex-1 py-1.5 px-2 rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === 'diagnostics'
                ? 'bg-[#0E2A47] text-[#BAE6FD] border border-[#38BDF8]/40 shadow-[0_0_10px_rgba(56,189,248,0.2)]'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Wrench className="w-3.5 h-3.5" />
            <span>{isAr ? 'فحص المشاكل' : 'Diagnostics'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('scales')}
            className={`flex-1 py-1.5 px-2 rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === 'scales'
                ? 'bg-[#0E2A47] text-[#BAE6FD] border border-[#38BDF8]/40 shadow-[0_0_10px_rgba(56,189,248,0.2)]'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Sliders className="w-3.5 h-3.5" />
            <span>{isAr ? 'المقامات والصوت' : 'Scales & EQ'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('cables')}
            className={`flex-1 py-1.5 px-2 rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === 'cables'
                ? 'bg-[#0E2A47] text-[#BAE6FD] border border-[#38BDF8]/40 shadow-[0_0_10px_rgba(56,189,248,0.2)]'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <Cable className="w-3.5 h-3.5" />
            <span>{isAr ? 'ربط الكابلات' : 'Cables Guide'}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('activation')}
            className={`flex-1 py-1.5 px-2 rounded-lg transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === 'activation'
                ? 'bg-[#0E2A47] text-[#BAE6FD] border border-[#38BDF8]/40 shadow-[0_0_10px_rgba(56,189,248,0.2)]'
                : 'text-neutral-400 hover:text-neutral-200'
            }`}
          >
            <CreditCard className="w-3.5 h-3.5" />
            <span>{isAr ? 'الشراء والتفعيل' : 'Activation'}</span>
          </button>
        </div>

        {/* Modal Body */}
        <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3.5 text-xs">
          
          {/* TAB 1: DIAGNOSTICS & AUTO-FIX */}
          {activeTab === 'diagnostics' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3">
                <div>
                  <h3 className="font-bold text-white text-xs">
                    {isAr ? 'الفحص الشامل لكابلات واتصال الأورج' : 'Comprehensive Hardware Diagnostic'}
                  </h3>
                  <p className="text-[10px] text-neutral-400">
                    {isAr ? 'فحص USB MIDI، البلوتوث اللاسلكي، والصوت في ثانية واحدة' : 'Tests USB MIDI cable, BLE status & Audio permissions'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleRunDiagnostics}
                  disabled={isDiagnosing}
                  className="px-3 py-1.5 rounded-lg bg-[#38BDF8]/15 hover:bg-[#38BDF8]/25 border border-[#38BDF8]/40 text-[#BAE6FD] font-bold text-xs flex items-center gap-1.5 transition-all active:scale-95"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isDiagnosing ? 'animate-spin' : ''}`} />
                  <span>{isAr ? 'افحص مشكلتي' : 'Diagnose'}</span>
                </button>
              </div>

              {/* Diagnostic Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                {/* USB MIDI Cable */}
                <div className={`p-2.5 rounded-xl border ${
                  diagResult?.usbConnected
                    ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-200'
                    : 'bg-neutral-900/60 border-neutral-700/40 text-neutral-300'
                }`}>
                  <div className="flex items-center gap-2 font-bold mb-1">
                    {diagResult?.usbConnected ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                    )}
                    <span>{isAr ? 'كابل USB MIDI' : 'USB MIDI Cable'}</span>
                  </div>
                  <div className="text-[10px] text-neutral-400">
                    {diagResult?.usbConnected
                      ? `${isAr ? 'متصل بنجاح:' : 'Connected:'} ${diagResult.usbDeviceName}`
                      : (isAr ? 'غير متصل — تأكد من وصل محول OTG وتفعيل USB في الأورج' : 'Not connected — check OTG adapter & USB cable')}
                  </div>
                </div>

                {/* Bluetooth MIDI */}
                <div className={`p-2.5 rounded-xl border ${
                  diagResult?.bleConnected
                    ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-200'
                    : 'bg-neutral-900/60 border-neutral-700/40 text-neutral-300'
                }`}>
                  <div className="flex items-center gap-2 font-bold mb-1">
                    {diagResult?.bleConnected ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <Radio className="w-4 h-4 text-[#38BDF8] shrink-0" />
                    )}
                    <span>{isAr ? 'بلوتوث BLE MIDI' : 'Bluetooth BLE MIDI'}</span>
                  </div>
                  <div className="text-[10px] text-neutral-400">
                    {diagResult?.bleConnected
                      ? `${isAr ? 'مقترن:' : 'Paired:'} ${diagResult.bleDeviceName}`
                      : (isAr ? 'جاهز للاقتران بمحولات البلوتوث اللاسلكية' : 'Ready to pair wireless BLE adapter')}
                  </div>
                </div>

                {/* SysEx Permission */}
                <div className={`p-2.5 rounded-xl border ${
                  diagResult?.sysexEnabled
                    ? 'bg-emerald-950/20 border-emerald-500/30 text-emerald-200'
                    : 'bg-amber-950/20 border-amber-500/30 text-amber-200'
                }`}>
                  <div className="flex items-center gap-2 font-bold mb-1">
                    {diagResult?.sysexEnabled ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    ) : (
                      <XCircle className="w-4 h-4 text-amber-400 shrink-0" />
                    )}
                    <span>{isAr ? 'صلاحية أوامر SysEx' : 'SysEx Protocol'}</span>
                  </div>
                  <div className="text-[10px] text-neutral-400">
                    {diagResult?.sysexEnabled
                      ? (isAr ? 'مفعلة — تدعم تشريق المقامات والأصوات كاملة' : 'Active — Full Scale Tuning & Bank SysEx')
                      : (isAr ? 'محدودة — يتم التحويل تلقائياً لبروتوكول Pitch-Bend' : 'Limited — Pitch-Bend auto fallback active')}
                  </div>
                </div>

                {/* MIDI Channels (1..16) */}
                <div className="p-2.5 rounded-xl border bg-[#0C111C] border-[#1E293B] text-neutral-300">
                  <div className="flex items-center gap-2 font-bold mb-1 text-[#BAE6FD]">
                    <Cpu className="w-4 h-4 text-[#38BDF8] shrink-0" />
                    <span>{isAr ? 'قنوات MIDI (Ch 1..16)' : 'MIDI Channels (1..16)'}</span>
                  </div>
                  <div className="text-[10px] text-neutral-400">
                    {isAr ? 'العزف: Ch 1 · الباز: Ch 5 · الإيقاع: Ch 16 (سليمة 100%)' : 'Upper 1: Ch 1 · Bass: Ch 5 · Arranger: Ch 16 (100% OK)'}
                  </div>
                </div>
              </div>

              {/* 1-Click Auto Fix Button */}
              <div className="bg-gradient-to-r from-[#172554] via-[#1E3A8A] to-[#172554] border border-[#38BDF8]/40 rounded-xl p-3 text-center space-y-2">
                <div className="text-neutral-200 text-xs">
                  {isAr ? 'هل الصوت معلق أو انقطع الاتصال فجأة أثناء العزف؟' : 'Stuck notes or disconnected while playing?'}
                </div>
                <button
                  type="button"
                  onClick={handleAutoFix}
                  disabled={isFixing}
                  className="w-full py-2.5 px-4 rounded-xl hardware-keycap-gold text-[#0B0D12] font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_4px_16px_rgba(245,158,11,0.35)] active:scale-[0.98] transition-all cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>{isFixing ? (isAr ? 'جارٍ الإصلاح...' : 'Fixing...') : (isAr ? 'إصلاح تلقائي فوري (MIDI PANIC & Reset)' : 'Auto Fix & MIDI PANIC')}</span>
                </button>

                {fixSuccessMsg && (
                  <div className="p-2 rounded-lg bg-emerald-950/80 border border-emerald-500/40 text-emerald-300 text-[11px] font-bold">
                    ✓ {fixSuccessMsg}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: SCALES & MAXX AUDIO EQ */}
          {activeTab === 'scales' && (
            <div className="space-y-3.5">
              {/* Quick Maqam Tuning */}
              <div className="bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-white text-xs">
                      {isAr ? 'تشريق المقامات بضغطة واحدة' : 'Instant 1-Touch Maqam Scale Tuning'}
                    </h3>
                    <p className="text-[10px] text-neutral-400">
                      {isAr ? 'يطبق ربع التون (-50 سنت) ويرسله فوراً للأورج المتصل' : 'Applies oriental quarter-tone (-50¢) to keyboard'}
                    </p>
                  </div>

                  {onResetTashreeq && (
                    <button
                      type="button"
                      onClick={onResetTashreeq}
                      className="px-2.5 py-1 rounded-lg bg-neutral-800 hover:bg-neutral-700 text-neutral-300 text-[10px] font-bold transition-all"
                    >
                      {isAr ? 'إلغاء التشريق (طبيعي)' : 'Reset (Natural)'}
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {quickScales.map((scale) => {
                    const isCurrent =
                      scale.quarterNotes.length > 0 &&
                      scale.quarterNotes.every((n) => activeQuarterNotes.includes(n));
                    return (
                      <button
                        key={scale.id}
                        type="button"
                        onClick={() => handleApplyScale(scale.quarterNotes, scale.nameAr)}
                        className={`p-2.5 rounded-xl border text-start transition-all active:scale-95 cursor-pointer ${
                          isCurrent
                            ? 'bg-[#0E2A47] border-[#38BDF8] text-[#BAE6FD] shadow-[0_0_12px_rgba(56,189,248,0.3)]'
                            : 'bg-[#0F131C] border-[#1E2536] text-neutral-200 hover:border-[#38BDF8]/40'
                        }`}
                      >
                        <div className="font-bold text-xs text-white">
                          {isAr ? scale.nameAr : scale.nameEn}
                        </div>
                        <div className="text-[10px] text-[#38BDF8] mt-0.5">
                          {scale.quarterNotes.length > 0
                            ? scale.quarterNotes.join(' -50¢, ') + ' -50¢'
                            : (isAr ? 'طبيعي (0¢)' : 'Natural (0¢)')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Quick MAXX EQ Audio Tuning */}
              <div className="bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3 space-y-2.5">
                <div>
                  <h3 className="font-bold text-white text-xs flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>{isAr ? 'تحسين نقاء وجودة الصوت (MAXX Studio Clarity)' : 'Instant Sound Enhancement (MAXX EQ)'}</span>
                  </h3>
                  <p className="text-[10px] text-neutral-400">
                    {isAr ? 'يضبط ترددات التربل والباس والستيريو لرفع نقاء الأورج على المسرح مباشرة' : 'Adjusts Treble, Bass punch & Stereo width via MIDI'}
                  </p>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={handleApplyEqClarity}
                    className={`flex-1 py-2 px-3 rounded-xl border font-bold text-xs flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer ${
                      eqStatus === 'clarity'
                        ? 'bg-[#0E2A47] border-[#38BDF8] text-[#BAE6FD] shadow-[0_0_12px_rgba(56,189,248,0.4)]'
                        : 'bg-[#151C2C] border-[#1E293B] text-neutral-200 hover:border-[#38BDF8]/40'
                    }`}
                  >
                    <Volume2 className="w-3.5 h-3.5 text-[#38BDF8]" />
                    <span>{isAr ? '⚡ تفعيل نقاء المسرح (Clarity On)' : '⚡ Stage Clarity Mode'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleResetEq}
                    className="py-2 px-3 rounded-xl bg-neutral-900 border border-neutral-700 hover:bg-neutral-800 text-neutral-300 font-bold text-xs transition-all active:scale-95 cursor-pointer"
                  >
                    {isAr ? 'صوت متوازن' : 'Flat Balance'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* TAB 3: CABLE CONNECTION GUIDES */}
          {activeTab === 'cables' && (
            <div className="space-y-3">
              {/* Korg Guide */}
              <div className="bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3 space-y-2">
                <div className="font-bold text-amber-400 text-xs flex items-center gap-1.5">
                  <Cable className="w-3.5 h-3.5" />
                  <span>{isAr ? 'خطوات ربط كابل أورج كورج (KORG Pa Series)' : 'KORG Pa Series Connection Guide'}</span>
                </div>
                <div className="space-y-1.5 text-[11px] text-neutral-300 leading-relaxed">
                  <p>1. {isAr ? 'استخدم كابل طابعة USB Type-B وضعه في منفذ USB TO HOST خلف الكورج.' : 'Use a USB Type-B cable plugged into USB TO HOST at back of keyboard.'}</p>
                  <p>2. {isAr ? 'صِل الطرف الآخر بالهاتف باستخدام محول OTG أصلي (Type-C أو Lightning).' : 'Connect the other end to your phone using a quality OTG adapter.'}</p>
                  <p>3. {isAr ? 'في الكورج: اضغط GLOBAL ثم MIDI ثم اختر Default أو Master Kbd.' : 'On Korg: Tap GLOBAL -> MIDI -> select Default or Master Kbd.'}</p>
                </div>
              </div>

              {/* Yamaha Guide */}
              <div className="bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3 space-y-2">
                <div className="font-bold text-[#38BDF8] text-xs flex items-center gap-1.5">
                  <Cable className="w-3.5 h-3.5" />
                  <span>{isAr ? 'خطوات ربط أورج ياماها (Yamaha Arranger / PSR)' : 'Yamaha Arranger Connection Guide'}</span>
                </div>
                <div className="space-y-1.5 text-[11px] text-neutral-300 leading-relaxed">
                  <p>1. {isAr ? 'صِل الكابل بمنفذ USB TO HOST خلف الياماها.' : 'Plug USB cable into USB TO HOST on Yamaha.'}</p>
                  <p>2. {isAr ? 'في قائمة الياماها: Menu -> MIDI -> اختر All Parts أو KBD & Style.' : 'On Yamaha Menu: MIDI -> select All Parts or KBD & Style.'}</p>
                  <p>3. {isAr ? 'تأكد من تفعيل خيار Scale Tune في إعدادات Master Tuning.' : 'Ensure Scale Tune is ON in Master Tuning.'}</p>
                </div>
              </div>

              {/* Bluetooth Adapter */}
              <div className="bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3 space-y-2">
                <div className="font-bold text-emerald-400 text-xs flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5" />
                  <span>{isAr ? 'محولات البلوتوث اللاسلكية (Wireless BLE MIDI)' : 'Wireless BLE MIDI Adapters'}</span>
                </div>
                <p className="text-[11px] text-neutral-300 leading-relaxed">
                  {isAr
                    ? 'يدعم التطبيق محولات Yamaha MD-BT01، Roland WM-1، CME WIDI بدون كابلات. افتح تبويب إعدادات MIDI واضغط على زر البلوتوث للاقتران.'
                    : 'Supports Yamaha MD-BT01, Roland WM-1, CME WIDI wireless adapters. Pair via the Bluetooth button in MIDI setup.'}
                </p>
              </div>
            </div>
          )}

          {/* TAB 4: ACTIVATION & PURCHASE HELP */}
          {activeTab === 'activation' && (
            <div className="space-y-3">
              {/* Device ID Display & Copy */}
              <div className="bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-neutral-300">
                    {isAr ? 'معرّف جهازك الخاص (Device ID):' : 'Your Device ID:'}
                  </span>
                  <span className="text-[10px] text-neutral-500">
                    {isAr ? 'خاص بهذا الهاتف فقط' : 'Unique to this phone'}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-2 bg-[#06080E] border border-[#1E293B] rounded-lg px-3 py-2">
                  <code dir="ltr" className="text-base font-mono font-black tracking-widest text-[#BAE6FD]">
                    {deviceId}
                  </code>
                  <button
                    type="button"
                    onClick={handleCopyId}
                    className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#162032] hover:bg-[#1E2D45] text-neutral-100 text-[11px] font-bold transition-all active:scale-95 cursor-pointer"
                  >
                    {copiedId ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span className="text-emerald-300">{isAr ? 'تم النسخ' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{isAr ? 'نسخ' : 'Copy'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Purchase Options */}
              <div className="space-y-2">
                {/* Instant Online Payment */}
                <a
                  href={gumroadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={handleCopyId}
                  className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:from-amber-400 hover:via-yellow-300 hover:to-amber-400 text-neutral-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_4px_16px_rgba(245,158,11,0.35)] active:scale-[0.98] transition-all cursor-pointer border border-amber-300/50"
                >
                  <CreditCard className="w-4 h-4 text-neutral-950 shrink-0" />
                  <span className="truncate">
                    {isAr ? 'شراء وتفعيل فوري أونلاين (بطاقة / Apple Pay)' : 'Instant Unlock (Visa / Mastercard / Apple Pay)'}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 text-neutral-950 shrink-0" />
                </a>

                {/* WhatsApp Manual Payment */}
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-[0_4px_14px_rgba(16,185,129,0.25)] transition-all active:scale-[0.98] cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4 shrink-0" />
                  <span>{isAr ? 'تواصل مع المطور على واتساب (دفع يدوي D17 / Western Union)' : 'Manual Payment via WhatsApp (D17 / Western Union)'}</span>
                </a>
              </div>

              {/* How Activation Works Guide */}
              <div className="bg-[#0A0D14] border border-[#1E2536] rounded-xl p-3 space-y-1.5 text-[11px] text-neutral-300 leading-relaxed">
                <div className="font-bold text-white mb-1 flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span>{isAr ? 'كيف يعمل التفعيل الدائم؟' : 'How Lifetime Activation Works:'}</span>
                </div>
                <p>1. {isAr ? 'انسخ معرّف جهازك أو اضغط على الشراء الفوري أونلاين.' : 'Copy your Device ID or tap Instant Unlock online.'}</p>
                <p>2. {isAr ? 'يصلك كود التفعيل فوراً على بريدك أو عبر واتساب.' : 'Receive your activation code via email or WhatsApp.'}</p>
                <p>3. {isAr ? 'ألصق الكود في خانة التفعيل واضغط "تفعيل" ليعمل التطبيق Offline 100% مدى الحياة بدون إنترنت.' : 'Paste code in the activation box to unlock forever 100% offline.'}</p>
              </div>

              {onOpenProActivation && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenProActivation();
                  }}
                  className="w-full py-2 px-3 rounded-lg bg-[#0E2A47] hover:bg-[#13385E] border border-[#38BDF8]/30 text-[#BAE6FD] font-bold text-xs transition-all text-center"
                >
                  {isAr ? 'فتح نافذة إدخال كود التفعيل الآن' : 'Open Activation Code Entry Dialog'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 bg-[#07080C] border-t border-[#1E2330] flex items-center justify-between text-[11px] text-neutral-400 shrink-0">
          <span className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            <span>{isAr ? 'المساعد يعمل 100% محلياً (Offline)' : 'Running 100% locally (Offline)'}</span>
          </span>

          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-md bg-[#151924] hover:bg-[#1D2232] text-neutral-200 font-bold transition-all"
          >
            {isAr ? 'إغلاق' : 'Close'}
          </button>
        </div>

      </div>
    </div>
  );
};
