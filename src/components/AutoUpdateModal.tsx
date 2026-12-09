import React from 'react';
import { RefreshCw, Zap, Sparkles } from 'lucide-react';
import { AutoUpdateState } from '../services/pwaUpdater';

interface AutoUpdateModalProps {
  state: AutoUpdateState;
  lang: 'ar' | 'en';
  onUpdateNow: () => void;
  onLater: () => void;
}

export const AutoUpdateModal: React.FC<AutoUpdateModalProps> = ({
  state,
  lang,
  onUpdateNow,
  onLater,
}) => {
  if (!state.updateAvailable || !state.modalVisible || !state.latestInfo) {
    return null;
  }

  const isAr = lang === 'ar';
  const { latestInfo, isUpdating, progress } = state;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="auto-update-title"
      className="fixed inset-0 z-[100] bg-[#000000]/90 backdrop-blur-md flex items-center justify-center p-4"
    >
      <div className="relative w-full max-w-lg rounded-3xl bg-gradient-to-b from-[#09090D] via-[#070709] to-[#050507] shadow-[inset_0_1px_0_rgba(56,189,248,0.16),0_20px_60px_rgba(0,0,0,0.92)] p-6 sm:p-7 text-center space-y-5 overflow-hidden">
        {/* Subtle Ice Cyan Ambient Glow */}
        <div className="pointer-events-none absolute -top-24 inset-x-10 h-40 rounded-full bg-[#38BDF8]/12 blur-3xl" />

        {/* Update Icon */}
        <div className="relative mx-auto w-20 h-20 rounded-full hardware-keycap-gold shadow-[0_0_24px_rgba(56,189,248,0.35)] flex items-center justify-center">
          <RefreshCw
            className={`w-10 h-10 text-[#0B0D12] ${
              isUpdating ? 'animate-spin' : 'animate-[spin_6s_linear_infinite]'
            }`}
          />
          <Sparkles className="w-5 h-5 text-[#0B0D12] absolute -top-1 -end-1" />
        </div>

        {/* Refined Headline */}
        <div className="space-y-1.5 relative">
          <h2
            id="auto-update-title"
            className="text-xl sm:text-2xl font-black text-[#BAE6FD] tracking-tight"
          >
            {isAr
              ? 'يتوفر تحديث جديد للتطبيق'
              : 'New App Update Available'}
          </h2>
          <p className="text-xs sm:text-sm font-semibold text-neutral-300">
            {isAr
              ? 'تحسينات في الأداء والاستقرار مع الحفاظ الكامل على إعداداتك وأصواتك المحفوظة.'
              : 'Performance and stability improvements while keeping all saved sounds and sets intact.'}
          </p>
        </div>

        {/* Version Info & Notes Card */}
        <div className="bg-[#050507] rounded-2xl p-3.5 text-start space-y-1.5 shadow-[inset_0_2px_10px_rgba(0,0,0,0.9)]">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="font-black text-[#7DD3FC]">
              {isAr ? `الإصدار: v${latestInfo.version}` : `Version: v${latestInfo.version}`}
            </span>
            <span dir="ltr" className="font-mono text-[10px] text-neutral-400">
              {latestInfo.buildTime.slice(0, 19).replace('T', ' ')}
            </span>
          </div>
          {latestInfo.notes && (
            <p className="text-xs sm:text-sm font-semibold text-[#F4F4F6] leading-relaxed">
              {latestInfo.notes}
            </p>
          )}
        </div>

        {/* Updating Ice Cyan Progress Bar OR Action Buttons */}
        {isUpdating ? (
          <div className="space-y-2.5 pt-1">
            <div className="flex items-center justify-between text-xs sm:text-sm font-black text-[#BAE6FD]">
              <span>
                {isAr
                  ? 'جاري تنزيل التحديث...'
                  : 'Downloading update...'}
              </span>
              <span dir="ltr" className="font-mono text-[#7DD3FC]">
                {progress}%
              </span>
            </div>
            <div className="w-full h-5 rounded-full bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.9)] p-0.5 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-[#0284C7] via-[#38BDF8] to-[#BAE6FD] transition-all duration-150"
                style={{ width: `${Math.max(8, progress)}%` }}
              />
            </div>
            <p className="text-[11px] font-semibold text-emerald-300">
              {isAr
                ? 'جاري تحديث الكاش المحلي للعمل بدون إنترنت ثم إعادة التشغيل...'
                : 'Updating offline cache and restarting automatically...'}
            </p>
          </div>
        ) : (
          <div className="space-y-3 pt-1">
            <button
              type="button"
              onClick={onUpdateNow}
              className="w-full py-4 px-6 rounded-2xl hardware-keycap-gold text-[#0B0D12] font-black text-base sm:text-lg flex items-center justify-center gap-2 shadow-[0_8px_24px_rgba(56,189,248,0.28)] hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer"
            >
              <Zap className="w-5 h-5 fill-current" />
              <span>
                {isAr ? 'تحديث التطبيق الآن' : 'Update App Now'}
              </span>
            </button>

            <button
              type="button"
              onClick={onLater}
              className="mx-auto block px-5 py-1.5 rounded-xl text-xs font-bold text-neutral-400 hover:text-white hover:bg-white/5 transition-colors cursor-pointer"
            >
              {isAr ? 'لاحقاً' : 'Later'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
