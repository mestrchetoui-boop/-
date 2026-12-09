import React from 'react';
import { AlertTriangle, RotateCcw, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  lang?: 'ar' | 'en';
  sectionName?: string;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  public state: ErrorBoundaryState = {
    hasError: false,
    errorMessage: '',
  };

  public static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message = error instanceof Error ? error.message : String(error || 'Unexpected UI error');
    return {
      hasError: true,
      errorMessage: message,
    };
  }

  public componentDidCatch(error: unknown, info: React.ErrorInfo): void {
    try {
      console.error('[ErrorBoundary] Safe UI recovery caught error:', error, info?.componentStack);
    } catch {}
  }

  private handleReset = () => {
    this.setState({ hasError: false, errorMessage: '' });
  };

  private handleSafeReload = () => {
    try {
      // Strictly preserves localStorage & IndexedDB user data; only forces fresh code reload
      const url = new URL(window.location.href);
      url.searchParams.set('v', String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      try {
        window.location.reload();
      } catch {}
    }
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isAr = this.props.lang === 'ar';

    return (
      <div
        dir={isAr ? 'rtl' : 'ltr'}
        className="min-h-[260px] w-full flex items-center justify-center p-4 bg-[#050507] text-[#F8FAFC]"
      >
        <div className="max-w-md w-full rounded-[14px] bg-gradient-to-b from-[#09090D] to-[#050507] p-5 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_16px_40px_rgba(0,0,0,0.9)] space-y-4 text-center">
          <div className="w-12 h-12 mx-auto rounded-xl bg-amber-500/15 shadow-[inset_0_1px_0_rgba(251,191,36,0.22)] flex items-center justify-center text-amber-400">
            <AlertTriangle className="w-6 h-6" />
          </div>

          <div className="space-y-1.5">
            <h2 className="text-base font-black text-[#F8FAFC]">
              {isAr ? 'تم تفعيل الحماية التلقائية للواجهة' : 'Safe Display Protection Active'}
            </h2>
            <p className="text-xs text-neutral-300 leading-relaxed">
              {isAr
                ? 'تم احتواء خطأ عرض مؤقت بأمان دون إغلاق التطبيق. جميع أصواتك وإيقاعاتك وألوانك وإعدادات الـ MIDI محفوظة بالكامل 100%.'
                : 'A temporary display error was safely contained. All your sounds, styles, colors, and MIDI settings remain 100% preserved.'}
            </p>
            {this.state.errorMessage && (
              <div className="mt-2 px-3 py-1.5 rounded-lg bg-[#050507] shadow-[inset_0_2px_8px_rgba(0,0,0,0.85)] text-[10px] font-mono text-neutral-400 break-words">
                {this.state.errorMessage}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
            <button
              type="button"
              onClick={this.handleReset}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[12px] bg-emerald-600 hover:bg-emerald-500 text-white shadow-[0_6px_16px_rgba(16,185,129,0.28)] text-xs font-black active:scale-95"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة المحاولة' : 'Try Again'}</span>
            </button>
            <button
              type="button"
              onClick={this.handleSafeReload}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-[12px] bg-[#12131A] hover:bg-[#1A1C26] text-[#F8FAFC] shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_4px_12px_rgba(0,0,0,0.75)] text-xs font-black active:scale-95"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{isAr ? 'إعادة تحميل آمنة' : 'Safe Reload'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
