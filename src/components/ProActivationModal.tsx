import React, { useState, useEffect, useRef } from 'react';
import { Crown, Lock, Copy, Check, MessageCircle, KeyRound, X, Sparkles, CreditCard } from 'lucide-react';
import {
  getDeviceId,
  activateProWithCodeOrGumroad,
  GUMROAD_PRODUCT_URL,
  getGumroadCheckoutUrl,
} from '../services/licenseService';

export const DEVELOPER_WHATSAPP_PHONE = '21653291487';
export { GUMROAD_PRODUCT_URL };

interface ProActivationModalProps {
  isOpen: boolean;
  onClose: () => void;
  onActivated: () => void;
  lockedFeatureLabel?: string;
  lang: 'ar' | 'en';
}

export const ProActivationModal: React.FC<ProActivationModalProps> = ({
  isOpen,
  onClose,
  onActivated,
  lockedFeatureLabel,
  lang,
}) => {
  const isAr = lang === 'ar';
  const [deviceId] = useState<string>(() => getDeviceId());
  const [codeInput, setCodeInput] = useState<string>('');
  const [copiedId, setCopiedId] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successDone, setSuccessDone] = useState<boolean>(false);
  const [isVerifying, setIsVerifying] = useState<boolean>(false);
  const waFallbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const clearWaTimer = () => {
      if (waFallbackTimerRef.current !== null) {
        window.clearTimeout(waFallbackTimerRef.current);
        waFallbackTimerRef.current = null;
      }
    };
    const handleVisibilityOrPageShow = () => {
      clearWaTimer();
    };
    document.addEventListener('visibilitychange', handleVisibilityOrPageShow);
    window.addEventListener('pageshow', handleVisibilityOrPageShow);
    return () => {
      clearWaTimer();
      document.removeEventListener('visibilitychange', handleVisibilityOrPageShow);
      window.removeEventListener('pageshow', handleVisibilityOrPageShow);
    };
  }, []);

  if (!isOpen) return null;

  const handleCopyDeviceId = () => {
    navigator.clipboard?.writeText(deviceId).catch(() => {});
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 1800);
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!codeInput.trim() || isVerifying) return;
    setErrorMsg(null);
    setIsVerifying(true);

    try {
      const res = await activateProWithCodeOrGumroad(codeInput);
      if (res.ok) {
        setSuccessDone(true);
        onActivated();
        setTimeout(() => {
          setSuccessDone(false);
          setCodeInput('');
          onClose();
        }, 1200);
      } else {
        const errCode = res.error;
        let msg = isAr ? 'كود التفعيل غير صحيح أو لا يطابق معرّف الجهاز.' : 'Invalid activation code.';
        if (errCode === 'MAX_USES_EXCEEDED') {
          msg = isAr ? 'تم استخدام هذا الكود على جهاز آخر مسبقاً.' : 'This license key has already been used on another device.';
        } else if (errCode === 'NETWORK_ERROR') {
          msg = isAr ? 'تعذر الاتصال بالإنترنت للتحقق من كود Gumroad. يرجى الاتصال بالإنترنت أو إدخال كود الجهاز.' : 'Network error verifying Gumroad key. Check internet connection.';
        }
        setErrorMsg(msg);
      }
    } catch {
      setErrorMsg(isAr ? 'حدث خطأ أثناء التحقق من الكود.' : 'Error verifying activation code.');
    } finally {
      setIsVerifying(false);
    }
  };

  const gumroadUrl = getGumroadCheckoutUrl(deviceId);

  const handleGumroadClick = () => {
    navigator.clipboard?.writeText(deviceId).catch(() => {});
    setCopiedId(true);
    setTimeout(() => setCopiedId(false), 2500);
  };

  const whatsappMessage = isAr
    ? `مرحباً، أريد شراء كود تفعيل النسخة الكاملة (PRO) لتطبيق KORG Oriental.\nمعرف الجهاز الخاص بي (Device ID): ${deviceId}`
    : `Hello, I would like to buy the PRO activation code for KORG Oriental.\nMy Device ID: ${deviceId}`;
  const encodedWaText = encodeURIComponent(whatsappMessage);
  // ضع رقمك التونسي الحقيقي هنا مكان XXXXXXXX (مثال: '21612345678')
  const rawDigits = DEVELOPER_WHATSAPP_PHONE.replace(/\D/g, '');
  const hasRealPhone =
    !DEVELOPER_WHATSAPP_PHONE.includes('X') && /^\d{8,15}$/.test(rawDigits);
  const waMeHref = hasRealPhone
    ? `https://wa.me/${rawDigits}?text=${encodedWaText}`
    : `https://wa.me/?text=${encodedWaText}`;
  const whatsappAppUri = hasRealPhone
    ? `whatsapp://send?phone=${rawDigits}&text=${encodedWaText}`
    : `whatsapp://send?text=${encodedWaText}`;

  const handleWhatsAppClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    // Never store any lock/cooldown in localStorage or state — always allow unlimited clicks
    if (waFallbackTimerRef.current !== null) {
      window.clearTimeout(waFallbackTimerRef.current);
      waFallbackTimerRef.current = null;
    }

    const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '');
    if (!isMobile) {
      // Desktop: allow native <a href={waMeHref} target="_blank"> navigation every single click
      return;
    }

    // Mobile / Android WebView: launch native whatsapp://send first, then clean wa.me fallback if still visible
    e.preventDefault();
    try {
      const schemeAnchor = document.createElement('a');
      schemeAnchor.href = whatsappAppUri;
      schemeAnchor.style.display = 'none';
      document.body.appendChild(schemeAnchor);
      schemeAnchor.click();
      document.body.removeChild(schemeAnchor);
    } catch {}

    waFallbackTimerRef.current = window.setTimeout(() => {
      waFallbackTimerRef.current = null;
      if (document.visibilityState === 'visible') {
        const webAnchor = document.createElement('a');
        webAnchor.href = waMeHref;
        webAnchor.target = '_blank';
        webAnchor.rel = 'noopener noreferrer';
        webAnchor.style.display = 'none';
        document.body.appendChild(webAnchor);
        webAnchor.click();
        document.body.removeChild(webAnchor);
      }
    }, 650);
  };

  return (
    <div className="fixed inset-0 z-50 bg-[#000000]/88 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-gradient-to-b from-[#09090D] to-[#050507] rounded-2xl max-w-md w-full shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_24px_60px_rgba(0,0,0,0.96)] overflow-hidden">
        
        {/* Header */}
        <div className="px-5 py-4 bg-gradient-to-r from-[#38BDF8]/14 via-[#38BDF8]/6 to-transparent flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#38BDF8]/15 flex items-center justify-center text-[#BAE6FD] shadow-[inset_0_1px_0_rgba(56,189,248,0.28)]">
              <Crown className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-black text-white flex items-center gap-1.5">
                <span>{isAr ? 'تفعيل النسخة الكاملة (PRO)' : 'Activate KORG Oriental PRO'}</span>
              </h3>
              <p className="text-[11px] text-[#BAE6FD]/90">
                {isAr ? 'ترخيص دائم مدى الحياة يعمل بدون إنترنت' : 'Lifetime Offline Activation'}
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

        {/* Body */}
        <div className="p-5 space-y-4 text-xs">
          {lockedFeatureLabel && (
            <div className="px-3 py-2 rounded-xl bg-[#38BDF8]/10 shadow-[inset_0_1px_0_rgba(56,189,248,0.18)] text-[#BAE6FD] flex items-center gap-2">
              <Lock className="w-3.5 h-3.5 text-[#38BDF8] shrink-0" />
              <span>
                {isAr
                  ? `الميزة متاحة في النسخة الكاملة: ${lockedFeatureLabel}`
                  : `PRO Feature: ${lockedFeatureLabel}`}
              </span>
            </div>
          )}

          {/* Pro Benefits */}
          <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3 space-y-1.5 text-[11px] text-neutral-300">
            <div className="font-bold text-[#BAE6FD] flex items-center gap-1.5 mb-1">
              <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>{isAr ? 'مزايا النسخة الكاملة (PRO):' : 'Included in PRO:'}</span>
            </div>
            <div>• {isAr ? 'فتح جميع أزرار الأصوات وصفحات المكتبة الكاملة' : 'Unlock all Sound Pads & full Library pages'}</div>
            <div>• {isAr ? 'تخصيص الأزرار وإضافة أصوات (MSB / LSB / PC)' : 'Custom button editing (Name, MSB / LSB / PC)'}</div>
            <div>• {isAr ? 'الوصول الكامل للمقامات والتشريق المباشر' : 'Full Maqamat & direct manual quarter-tone tuning'}</div>
            <div>• {isAr ? 'فتح قناة Ch 16، أزرار P0-P7 و SAVE، والنسخ الاحتياطي' : 'Unlock Ch 16, P0-P7 & SAVE, plus Backup Export/Import'}</div>
          </div>

          {/* Device ID Display */}
          <div className="bg-[#050507] shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)] rounded-xl p-3.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-bold text-neutral-400">
                {isAr ? 'معرف الجهاز الخاص بك (Device ID):' : 'Your Device ID:'}
              </span>
              <span className="text-[10px] text-neutral-500">
                {isAr ? 'معرّف ثابت للجهاز' : 'Fixed per device'}
              </span>
            </div>

            <div className="flex items-center justify-between gap-2 bg-[#0D0E14] shadow-[inset_0_1px_0_rgba(56,189,248,0.14)] rounded-lg px-3 py-2">
              <code dir="ltr" className="text-lg font-mono font-black tracking-[0.25em] text-[#BAE6FD] select-all">
                {deviceId}
              </code>
              <button
                type="button"
                onClick={handleCopyDeviceId}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#151722] hover:bg-[#1E2130] text-neutral-100 text-[11px] font-bold transition-colors shrink-0"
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

          {/* Purchase CTA Buttons (Gold Instant Card Payment & WhatsApp Manual) */}
          <div className="space-y-2 pt-1">
            {/* Instant Gold Card Payment Button (Gumroad Auto-Activation) */}
            <a
              href={gumroadUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleGumroadClick}
              className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-amber-500 via-yellow-400 to-amber-500 hover:from-amber-400 hover:via-yellow-300 hover:to-amber-400 text-neutral-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-[0_4px_20px_rgba(245,158,11,0.35)] active:scale-[0.98] transition-all cursor-pointer border border-amber-300/50"
            >
              <CreditCard className="w-4 h-4 text-neutral-950 shrink-0" />
              <span className="truncate">
                {isAr
                  ? 'شراء وتفعيل فوري (Visa / Mastercard / Apple Pay)'
                  : 'Instant Unlock (Visa / Mastercard / Apple Pay)'}
              </span>
            </a>

            {/* WhatsApp Purchase CTA — Always enabled & clickable every time */}
            <a
              href={waMeHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleWhatsAppClick}
              className="w-full py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-[0_8px_20px_rgba(16,185,129,0.28)] transition-all active:scale-[0.98] cursor-pointer"
            >
              <MessageCircle className="w-4 h-4 shrink-0" />
              <span>{isAr ? 'تواصل عبر واتساب لشراء كود التفعيل' : 'Contact via WhatsApp to Buy Code'}</span>
            </a>

            {/* Hint Notice */}
            <p className="text-[10px] text-neutral-400 text-center">
              {isAr
                ? '⚡ عند الشراء بالبطاقة يتم نسخ معرّف جهازك تلقائياً ويصلك كود التفعيل فوراً.'
                : '⚡ Your Device ID is copied automatically and your activation code is delivered instantly.'}
            </p>
          </div>

          {/* Activation Code Form */}
          <form onSubmit={handleActivate} className="space-y-2.5 pt-1">
            <label className="text-xs font-bold text-neutral-200 flex items-center gap-1.5">
              <KeyRound className="w-3.5 h-3.5 text-[#38BDF8]" />
              <span>{isAr ? 'أدخل كود التفعيل (Activation Code):' : 'Enter Activation Code:'}</span>
            </label>

            <div className="flex gap-2">
              <input
                type="text"
                dir="ltr"
                value={codeInput}
                onChange={(e) => {
                  setCodeInput(e.target.value.toUpperCase());
                  if (errorMsg) setErrorMsg(null);
                }}
                placeholder="XXXX-XXXX"
                className="flex-1 bg-[#050507] text-[#BAE6FD] font-mono font-bold text-sm tracking-widest text-center shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] rounded-xl px-3 py-2.5 focus:outline-none focus:ring-1 focus:ring-[#38BDF8] uppercase"
              />
              <button
                type="submit"
                disabled={!codeInput.trim() || successDone || isVerifying}
                className="px-4 py-2.5 rounded-xl hardware-keycap-gold disabled:opacity-50 text-[#0B0D12] font-black text-xs transition-all active:scale-95 shrink-0 flex items-center justify-center min-w-[72px]"
              >
                {isVerifying ? (
                  <span className="w-4 h-4 border-2 border-[#0B0D12] border-t-transparent rounded-full animate-spin" />
                ) : (
                  isAr ? 'تفعيل' : 'Unlock'
                )}
              </button>
            </div>

            {errorMsg && (
              <div className="text-[11px] font-bold text-rose-400 bg-rose-950/40 rounded-lg px-3 py-2">
                {errorMsg}
              </div>
            )}

            {successDone && (
              <div className="text-xs font-bold text-emerald-300 bg-emerald-950/50 rounded-lg px-3 py-2 flex items-center gap-2">
                <Check className="w-4 h-4 text-emerald-400" />
                <span>{isAr ? 'تم تفعيل النسخة الكاملة بنجاح' : 'PRO Version Activated'}</span>
              </div>
            )}
          </form>
        </div>

      </div>
    </div>
  );
};
