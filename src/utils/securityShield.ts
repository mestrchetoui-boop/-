/**
 * Maqam Stage Pro Runtime Security Shield
 * Protects UI inspection, blocks runtime eval()/XSS injection vectors,
 * and preserves uninterrupted real-time WebAudio / WebMIDI performance.
 */

let shieldInitialized = false;

export function initSecurityShield(): void {
  if (shieldInitialized || typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }
  shieldInitialized = true;

  // 1. Block DevTools & View-Source keyboard shortcuts
  window.addEventListener(
    'keydown',
    (e: KeyboardEvent) => {
      const key = (e.key || '').toUpperCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;

      if (key === 'F12') {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (ctrlOrMeta && e.shiftKey && (key === 'I' || key === 'J' || key === 'C' || key === 'K')) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      if (ctrlOrMeta && (key === 'U' || key === 'S')) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      // macOS Safari/Chrome Option+Cmd+I / J / C / U
      if (e.metaKey && e.altKey && (key === 'I' || key === 'J' || key === 'C' || key === 'U')) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true }
  );

  // 2. Block right-click Inspect menu outside text inputs
  document.addEventListener(
    'contextmenu',
    (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
        return;
      }
      e.preventDefault();
    },
    { capture: true }
  );

  // 3. Neutralize runtime eval() in production builds without breaking Vite dev HMR/bootstrap
  if (import.meta.env.PROD) {
    try {
      const blockedEval = function () {
        throw new Error('Blocked by Maqam Stage Pro Security Policy');
      };
      Object.defineProperty(window, 'eval', {
        value: blockedEval,
        writable: false,
        configurable: false,
      });
    } catch {}
  }

  // 4. Neutralize javascript: URL clicks if injected dynamically
  document.addEventListener(
    'click',
    (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      const anchor = target?.closest?.('a[href]') as HTMLAnchorElement | null;
      if (!anchor) return;
      const href = (anchor.getAttribute('href') || '').trim().toLowerCase();
      if (href.startsWith('javascript:') || href.startsWith('vbscript:') || href.startsWith('data:text/html')) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    { capture: true }
  );
}
