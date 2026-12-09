import { createRoot } from 'react-dom/client';
import './index.css';
import App from './App.tsx';
import { registerPwaAutoUpdate } from './services/pwaUpdater.ts';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initSecurityShield } from './utils/securityShield';

initSecurityShield();

if (import.meta.env.DEV) {
  try {
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker.getRegistrations().then((regs) => {
        regs.forEach((reg) => {
          void reg.unregister();
        });
      });
    }
    if ('caches' in window) {
      void caches.keys().then((keys) => {
        keys.forEach((k) => {
          if (k.startsWith('korg-pro-')) {
            void caches.delete(k);
          }
        });
      });
    }
  } catch {
    // Non-fatal in restricted WebViews
  }
} else {
  try {
    registerPwaAutoUpdate();
  } catch {
    // Non-fatal in restricted offline WebViews
  }
}

const rootEl =
  document.getElementById('root') ||
  (() => {
    const el = document.createElement('div');
    el.id = 'root';
    document.body?.appendChild(el);
    return el;
  })();

createRoot(rootEl).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
