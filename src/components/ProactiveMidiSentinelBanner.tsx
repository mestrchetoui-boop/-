import React from 'react';
import { Usb, AlertTriangle, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { SentinelAlert } from '../services/midiSentinelService';

export interface ProactiveMidiSentinelBannerProps {
  alert: SentinelAlert | null;
  isAr: boolean;
  onOpenCopilotGuide: (alert: SentinelAlert) => void;
  onDismiss: () => void;
}

export const ProactiveMidiSentinelBanner: React.FC<ProactiveMidiSentinelBannerProps> = ({
  alert,
  isAr,
  onOpenCopilotGuide,
  onDismiss,
}) => {
  if (!alert) return null;

  const isCableAlert = alert.scenario === 'unrecognized_cable';
  const mainMessage = isAr ? alert.bannerTextAr : alert.bannerTextEn;

  return (
    <div
      role="status"
      aria-live="polite"
      dir={isAr ? 'rtl' : 'ltr'}
      className="fixed bottom-3 left-3 right-3 sm:left-auto sm:end-5 sm:max-w-lg z-[9920] pointer-events-auto"
    >
      <div className="bg-[#0B0D14]/95 backdrop-blur-md border border-[#F5D061]/55 rounded-2xl shadow-[0_14px_36px_rgba(0,0,0,0.88)] flex items-center gap-1.5 overflow-hidden">
        <button
          type="button"
          onClick={() => onOpenCopilotGuide(alert)}
          className="flex-1 min-w-0 min-h-[44px] px-3 py-2 flex items-center gap-2.5 text-start hover:bg-white/5 active:bg-white/10 transition-colors cursor-pointer"
        >
          <span className="w-8 h-8 rounded-xl bg-[#F5D061]/15 border border-[#F5D061]/40 text-[#F5D061] flex items-center justify-center shrink-0">
            {isCableAlert ? (
              <Usb className="w-4 h-4" />
            ) : (
              <AlertTriangle className="w-4 h-4" />
            )}
          </span>

          <span
            className="flex-1 min-w-0 text-[11px] sm:text-xs font-medium text-neutral-100 leading-snug line-clamp-2"
            style={{ unicodeBidi: 'plaintext' }}
          >
            {mainMessage}
          </span>

          {isAr ? (
            <ChevronLeft className="w-4 h-4 text-[#F5D061] shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-[#F5D061] shrink-0" />
          )}
        </button>

        <button
          type="button"
          onClick={onDismiss}
          aria-label={isAr ? 'إغلاق التنبيه' : 'Dismiss alert'}
          title={isAr ? 'إغلاق التنبيه' : 'Dismiss alert'}
          className="min-w-[44px] min-h-[44px] flex items-center justify-center text-neutral-400 hover:text-white hover:bg-white/10 active:scale-95 transition-all shrink-0 cursor-pointer border-s border-[#F5D061]/20"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
