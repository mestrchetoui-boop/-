/**
 * In-App Over-The-Air (OTA) Updater & 100% Offline-First Service Worker Manager.
 * - Registers /sw.js for full offline execution inside PWA and Capacitor WebView.
 * - Background update check polls version.json directly from GitHub Pages (OTA_GITHUB_PAGES_BASE_URL)
 *   on startup & every 3 minutes when online (with silent offline/CORS/404 handling).
 * - On "⚡ تحديث التطبيق الآن" (or Header 🔄 تحديث), downloads updated files directly from
 *   GitHub Pages inside the app, validates HTML integrity, stores them into local Service Worker /
 *   Cache Storage ('/' & '/index.html' + assets), saves buildTime in localStorage without wiping
 *   user presets/sounds/PRO license, and calls window.location.reload() internally — NEVER opens an
 *   external browser.
 */

export const OTA_GITHUB_PAGES_BASE_URL = 'https://mestrchetoui-boop.github.io/Korg-stage-pro';
export const OFFLINE_CACHE_NAME = 'korg-pro-offline-v1';
export const APP_BUILD_TIME_STORAGE_KEY = 'korg_app_build_time_v1';
const CHECK_INTERVAL_MS = 3 * 60 * 1000; // 3 minutes

export interface AppVersionPayload {
  version: string;
  buildTime: string;
  notes: string;
}

export interface AutoUpdateState {
  updateAvailable: boolean;
  modalVisible: boolean;
  isUpdating: boolean;
  progress: number;
  latestInfo: AppVersionPayload | null;
  sourceBaseUrl?: string;
  isPreview?: boolean;
}

type UpdateListener = (state: AutoUpdateState) => void;

export function normalizeOtaBaseUrl(url: string): string {
  return String(url || '').trim().replace(/\/+$/, '');
}

/**
 * Returns true if the URL targets a concrete GitHub Pages site (e.g. https://user.github.io/repo)
 * rather than bare placeholder https://github.io.
 */
export function isConcreteGitHubPagesUrl(url: string): boolean {
  const clean = normalizeOtaBaseUrl(url);
  return /^https:\/\/[a-z0-9-]+\.github\.io(?:\/[^?#]*)?$/i.test(clean);
}

/**
 * Resolves ordered OTA base URLs to probe in background checks:
 * 1) Always checks configured GitHub Pages URL first.
 * 2) If configured URL is still bare https://github.io (without <username>.github.io/<repo>),
 *    also includes current origin as silent same-origin fallback so self-hosted PWA updates still work.
 */
export function getOtaCandidateBaseUrls(
  configuredBase: string = OTA_GITHUB_PAGES_BASE_URL,
  currentOrigin: string = typeof window !== 'undefined' ? window.location.origin : ''
): string[] {
  const candidates: string[] = [];
  const cleanConfigured = normalizeOtaBaseUrl(configuredBase);
  const cleanOrigin = normalizeOtaBaseUrl(currentOrigin);

  if (cleanConfigured && /^https?:\/\//i.test(cleanConfigured)) {
    candidates.push(cleanConfigured);
  }

  if (
    !isConcreteGitHubPagesUrl(cleanConfigured) &&
    cleanOrigin &&
    /^https?:\/\//i.test(cleanOrigin) &&
    !candidates.includes(cleanOrigin)
  ) {
    candidates.push(cleanOrigin);
  }

  return candidates;
}

export function validateOtaHtmlPayload(htmlText: string): boolean {
  return (
    typeof htmlText === 'string' &&
    htmlText.length > 400 &&
    htmlText.includes('<div id="root"') &&
    htmlText.includes('</html>')
  );
}

export function extractOtaAssetPathsFromHtml(htmlText: string): string[] {
  const assets = new Set<string>();
  if (typeof htmlText !== 'string' || !htmlText) return [];
  const regex = /<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["']/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(htmlText)) !== null) {
    const raw = (match[1] || '').trim();
    if (!raw || raw.startsWith('data:') || raw.startsWith('http://') || raw.startsWith('https://')) {
      continue;
    }
    const cleanRel = '/' + raw.replace(/^\.?\//, '');
    if (!cleanRel.endsWith('/version.json') && !cleanRel.startsWith('/src/')) {
      assets.add(cleanRel);
    }
  }
  return Array.from(assets);
}

export function evaluateVersionComparison(
  remote: Partial<AppVersionPayload> | null | undefined,
  savedBuildTime: string | null
): { shouldSaveBaseline: boolean; hasUpdate: boolean; cleanInfo: AppVersionPayload | null } {
  if (!remote || typeof remote.buildTime !== 'string' || !remote.buildTime.trim()) {
    return { shouldSaveBaseline: false, hasUpdate: false, cleanInfo: null };
  }
  const cleanInfo: AppVersionPayload = {
    version:
      typeof remote.version === 'string' && remote.version.trim()
        ? remote.version.trim()
        : '1.0.1',
    buildTime: remote.buildTime.trim(),
    notes:
      typeof remote.notes === 'string' && remote.notes.trim()
        ? remote.notes.trim()
        : 'تحسينات جديدة وإصلاحات شاملة',
  };

  if (!savedBuildTime) {
    return { shouldSaveBaseline: true, hasUpdate: false, cleanInfo };
  }

  if (cleanInfo.buildTime !== savedBuildTime) {
    return { shouldSaveBaseline: false, hasUpdate: true, cleanInfo };
  }

  return { shouldSaveBaseline: false, hasUpdate: false, cleanInfo };
}

class AppAutoUpdateManager {
  private listeners = new Set<UpdateListener>();
  private swRegistration: ServiceWorkerRegistration | null = null;
  private initialized = false;
  private lastCheckAt = 0;
  private lastDismissedBuildTime: string | null = null;
  private activeOtaSourceBaseUrl: string = normalizeOtaBaseUrl(OTA_GITHUB_PAGES_BASE_URL);

  private state: AutoUpdateState = {
    updateAvailable: false,
    modalVisible: false,
    isUpdating: false,
    progress: 0,
    latestInfo: null,
    sourceBaseUrl: normalizeOtaBaseUrl(OTA_GITHUB_PAGES_BASE_URL),
    isPreview: false,
  };

  public getState(): AutoUpdateState {
    return { ...this.state };
  }

  public subscribe(cb: UpdateListener): () => void {
    this.listeners.add(cb);
    cb(this.getState());
    return () => {
      this.listeners.delete(cb);
    };
  }

  private emit() {
    const snap = this.getState();
    this.listeners.forEach((cb) => {
      try {
        cb(snap);
      } catch {}
    });
  }

  private setState(patch: Partial<AutoUpdateState>) {
    this.state = { ...this.state, ...patch };
    this.emit();
  }

  public register(): void {
    if (this.initialized || typeof window === 'undefined') return;
    this.initialized = true;

    if (window.location.pathname.endsWith('korg-offline.html')) return;

    const boot = async () => {
      if ('serviceWorker' in navigator && window.location.protocol.startsWith('http')) {
        try {
          const registration = await navigator.serviceWorker.register('./sw.js', {
            updateViaCache: 'none',
          });
          this.swRegistration = registration;

          if (registration.waiting) {
            registration.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
          registration.addEventListener('updatefound', () => {
            const installing = registration.installing;
            if (!installing) return;
            installing.addEventListener('statechange', () => {
              if (installing.state === 'installed' && navigator.serviceWorker.controller) {
                installing.postMessage({ type: 'SKIP_WAITING' });
              }
            });
          });
        } catch {
          // Silently ignore if SW registration is unavailable
        }
      }

      // Check immediately on startup
      void this.checkNow(true);
    };

    if (document.readyState === 'complete') {
      void boot();
    } else {
      window.addEventListener('load', () => void boot(), { once: true });
    }

    // Silent background check every 3 minutes when online
    window.setInterval(() => {
      if (navigator.onLine && !this.state.isUpdating) {
        void this.checkNow(false);
      }
    }, CHECK_INTERVAL_MS);

    // Silent re-check when connection is restored or app returns to foreground
    window.addEventListener('online', () => {
      void this.checkNow(false);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        const now = Date.now();
        if (now - this.lastCheckAt >= 20_000) {
          void this.checkNow(false);
        }
      }
    });
  }

  private async fetchVersionFromBase(baseUrl: string): Promise<Partial<AppVersionPayload> | null> {
    const cleanBase = normalizeOtaBaseUrl(baseUrl);
    if (!cleanBase) return null;

    const isCrossOrigin =
      typeof window !== 'undefined' && !cleanBase.startsWith(window.location.origin);
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutMs = isCrossOrigin ? 4500 : 6000;
    const timer = controller ? window.setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      // Query param + cache:'no-store' avoids CORS preflight on GitHub Pages while bypassing all caches
      const res = await fetch(`${cleanBase}/version.json?t=${Date.now()}`, {
        method: 'GET',
        mode: isCrossOrigin ? 'cors' : 'same-origin',
        cache: 'no-store',
        signal: controller?.signal,
      });

      if (!res.ok) return null;

      const text = await res.text();
      if (!text || text.trim().startsWith('<')) return null;

      const parsed = JSON.parse(text) as Partial<AppVersionPayload>;
      return parsed;
    } catch {
      return null;
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
  }

  public async checkNow(force = false): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    if (this.state.isUpdating) return false;
    if (!navigator.onLine) return false;
    if (!window.location.protocol.startsWith('http')) return false;

    const now = Date.now();
    if (!force && now - this.lastCheckAt < 10_000) {
      return this.state.updateAvailable;
    }
    this.lastCheckAt = now;

    try {
      const candidates = getOtaCandidateBaseUrls(
        OTA_GITHUB_PAGES_BASE_URL,
        window.location.origin
      );

      let remote: Partial<AppVersionPayload> | null = null;
      let resolvedBase = normalizeOtaBaseUrl(OTA_GITHUB_PAGES_BASE_URL);

      for (const base of candidates) {
        const payload = await this.fetchVersionFromBase(base);
        if (payload && typeof payload.buildTime === 'string' && payload.buildTime.trim()) {
          remote = payload;
          resolvedBase = base;
          break;
        }
      }

      if (!remote) return false;

      let savedBuildTime: string | null = null;
      try {
        savedBuildTime = localStorage.getItem(APP_BUILD_TIME_STORAGE_KEY);
      } catch {}

      const evaluated = evaluateVersionComparison(remote, savedBuildTime);
      if (evaluated.shouldSaveBaseline && evaluated.cleanInfo) {
        this.activeOtaSourceBaseUrl = resolvedBase;
        try {
          localStorage.setItem(APP_BUILD_TIME_STORAGE_KEY, evaluated.cleanInfo.buildTime);
        } catch {}
        return false;
      }

      if (evaluated.hasUpdate && evaluated.cleanInfo) {
        this.activeOtaSourceBaseUrl = resolvedBase;
        const dismissedSame = this.lastDismissedBuildTime === evaluated.cleanInfo.buildTime;
        this.setState({
          updateAvailable: true,
          latestInfo: evaluated.cleanInfo,
          sourceBaseUrl: resolvedBase,
          modalVisible: dismissedSame ? this.state.modalVisible : true,
        });
        return true;
      }

      return false;
    } catch {
      // Offline or unreachable — ignore completely silently without any error UI
      return false;
    }
  }

  public dismissForLater(): void {
    if (this.state.isUpdating) return;
    if (this.state.isPreview) {
      this.setState({
        updateAvailable: false,
        modalVisible: false,
        isUpdating: false,
        progress: 0,
        latestInfo: null,
        isPreview: false,
      });
      return;
    }
    if (this.state.latestInfo?.buildTime) {
      this.lastDismissedBuildTime = this.state.latestInfo.buildTime;
    }
    this.setState({ modalVisible: false });
  }

  public openUpdateModal(): void {
    if (!this.state.updateAvailable) return;
    this.setState({ modalVisible: true });
  }

  public triggerPreviewUpdateAlert(isAr = true): void {
    if (this.state.isUpdating) return;
    this.setState({
      updateAvailable: true,
      modalVisible: true,
      isUpdating: false,
      progress: 0,
      isPreview: true,
      sourceBaseUrl: normalizeOtaBaseUrl(OTA_GITHUB_PAGES_BASE_URL),
      latestInfo: {
        version: '1.0.15',
        buildTime: new Date().toISOString(),
        notes: isAr
          ? 'معاينة تجريبية لبطاقة التحديث التلقائي وشريط التقدم السماوي الثلجي وتحسينات الأوفلاين 100%.'
          : 'Live preview of the Auto-Update Alert, Ice Cyan progress bar, and 100% offline cache refresh.',
      },
    });
  }

  private collectCurrentDocumentAssetUrls(): string[] {
    const urls = new Set<string>([
      '/',
      '/index.html',
      '/manifest.json',
      '/favicon.ico',
      '/icon.svg',
      '/apple-touch-icon.png',
      '/pwa-192x192.png',
      '/pwa-512x512.png',
      '/pwa-maskable-512x512.png',
    ]);
    try {
      document
        .querySelectorAll(
          'script[src], link[rel="stylesheet"][href], link[rel="icon"][href], link[rel="apple-touch-icon"][href]'
        )
        .forEach((el) => {
          const raw = el.getAttribute('src') || el.getAttribute('href');
          if (!raw) return;
          try {
            const parsed = new URL(raw, window.location.origin);
            if (
              parsed.origin === window.location.origin &&
              !parsed.pathname.endsWith('/version.json') &&
              !parsed.pathname.startsWith('/src/')
            ) {
              urls.add(parsed.pathname + parsed.search);
            }
          } catch {}
        });
    } catch {}
    return Array.from(urls);
  }

  private async refreshCacheViaSw(
    urls: string[],
    sourceBaseUrl: string
  ): Promise<{ handled: boolean; updatedHtml: boolean }> {
    const targetWorker =
      navigator.serviceWorker?.controller ||
      this.swRegistration?.active ||
      this.swRegistration?.waiting;
    if (!targetWorker) return { handled: false, updatedHtml: false };

    return await new Promise<{ handled: boolean; updatedHtml: boolean }>((resolve) => {
      const channel = new MessageChannel();
      const timeoutId = window.setTimeout(
        () => resolve({ handled: true, updatedHtml: false }),
        12000
      );

      channel.port1.onmessage = (event) => {
        const msg = event.data || {};
        if (msg.type === 'CACHE_PROGRESS' && typeof msg.progress === 'number') {
          this.setState({
            progress: Math.max(this.state.progress, Math.min(98, msg.progress)),
          });
        } else if (msg.type === 'CACHE_DONE') {
          window.clearTimeout(timeoutId);
          resolve({ handled: true, updatedHtml: Boolean(msg.updatedHtml) });
        }
      };

      try {
        targetWorker.postMessage(
          { type: 'REFRESH_CACHE', urls, sourceBaseUrl },
          [channel.port2]
        );
      } catch {
        window.clearTimeout(timeoutId);
        resolve({ handled: false, updatedHtml: false });
      }
    });
  }

  private isCodeAssetCacheUrl(urlString: string): boolean {
    try {
      const origin = typeof window !== 'undefined' ? window.location.origin : 'https://localhost';
      const parsed = new URL(urlString, origin);
      const p = (parsed.pathname || '/').toLowerCase();
      return (
        p === '/' ||
        p.endsWith('/') ||
        p.endsWith('/index.html') ||
        p.endsWith('.html') ||
        p.endsWith('.htm') ||
        p.endsWith('.js') ||
        p.endsWith('.mjs') ||
        p.endsWith('.css')
      );
    } catch {
      return false;
    }
  }

  /**
   * Clears ONLY HTML/JS/CSS code entries from Cache Storage & removes stale cache buckets.
   * Strictly NEVER clears localStorage or IndexedDB so all user sounds, colors, and MIDI settings stay 100% safe.
   */
  private async purgeCodeOnlyBrowserCache(): Promise<void> {
    if (typeof window === 'undefined' || !('caches' in window)) return;
    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const keys = await cache.keys();
      await Promise.all(
        keys.map((req) => (this.isCodeAssetCacheUrl(req.url) ? cache.delete(req) : Promise.resolve(false)))
      );
    } catch {}
    try {
      const allBucketNames = await caches.keys();
      await Promise.all(
        allBucketNames
          .filter((name) => name !== OFFLINE_CACHE_NAME)
          .map((oldName) => caches.delete(oldName))
      );
    } catch {}
  }

  private forceHardReloadWithCacheBust(): void {
    try {
      const url = new URL(window.location.href);
      url.searchParams.set('v', String(Date.now()));
      window.location.replace(url.toString());
    } catch {
      try {
        window.location.reload();
      } catch {}
    }
  }

  private async refreshCacheDirectly(urls: string[], sourceBaseUrl: string): Promise<void> {
    if (typeof window === 'undefined' || !('caches' in window)) return;
    const cleanSourceBase = normalizeOtaBaseUrl(sourceBaseUrl) || window.location.origin;
    const isCrossOrigin = !cleanSourceBase.startsWith(window.location.origin);
    const fetchMode: RequestMode = isCrossOrigin ? 'cors' : 'same-origin';

    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      let discoveredAssets: string[] = [];

      // 1. Download fresh index.html from OTA source and validate before replacing cached shell
      try {
        const htmlRes = await fetch(`${cleanSourceBase}/index.html?t=${Date.now()}`, {
          method: 'GET',
          mode: fetchMode,
          cache: 'no-store',
        });
        if (htmlRes && htmlRes.ok) {
          const htmlText = await htmlRes.text();
          if (validateOtaHtmlPayload(htmlText)) {
            await this.purgeCodeOnlyBrowserCache();
            discoveredAssets = extractOtaAssetPathsFromHtml(htmlText);
            const storedHtmlRes = new Response(htmlText, {
              status: 200,
              statusText: 'OK',
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
            const baseScopeUrl = new URL('./', window.location.href).href;
            await cache.put(new URL('index.html', baseScopeUrl).href, storedHtmlRes.clone());
            await cache.put(baseScopeUrl, storedHtmlRes.clone());
            await cache.put('/index.html', storedHtmlRes.clone());
            await cache.put('/', storedHtmlRes.clone());
          }
        }
      } catch {
        // Preserve existing working offline HTML if download fails
      }

      this.setState({ progress: Math.max(this.state.progress, 40) });

      // 2. Cache remaining assets mapped to local paths inside OFFLINE_CACHE_NAME
      const targetAssets = Array.from(new Set([...urls, ...discoveredAssets])).filter(
        (u) => u && u !== '/' && u !== '/index.html' && !u.endsWith('/version.json')
      );
      const total = Math.max(1, targetAssets.length);
      let done = 0;

      for (const relPath of targetAssets) {
        try {
          const cleanRel = '/' + relPath.replace(/^\/+/, '');
          const res = await fetch(`${cleanSourceBase}${cleanRel}`, {
            method: 'GET',
            mode: fetchMode,
            cache: 'no-store',
          });
          if (res && res.ok && res.type !== 'opaque') {
            await cache.put(cleanRel, res);
          }
        } catch {}
        done++;
        this.setState({
          progress: Math.max(
            this.state.progress,
            Math.min(96, 40 + Math.round((done / total) * 56))
          ),
        });
      }
    } catch {}
  }

  public async applyUpdateNow(): Promise<void> {
    if (this.state.isUpdating) return;

    if (this.state.isPreview) {
      this.setState({ isUpdating: true, modalVisible: true, progress: 12 });
      for (const pct of [28, 46, 65, 84, 100]) {
        await new Promise((r) => setTimeout(r, 220));
        this.setState({ progress: pct });
      }
      await new Promise((r) => setTimeout(r, 650));
      this.setState({
        updateAvailable: false,
        modalVisible: false,
        isUpdating: false,
        progress: 0,
        latestInfo: null,
        isPreview: false,
      });
      return;
    }

    this.setState({ isUpdating: true, modalVisible: true, progress: 10 });

    const assetUrls = this.collectCurrentDocumentAssetUrls();
    const candidates = getOtaCandidateBaseUrls(
      this.state.sourceBaseUrl || this.activeOtaSourceBaseUrl || OTA_GITHUB_PAGES_BASE_URL,
      window.location.origin
    );
    const preferredSourceBase =
      this.state.sourceBaseUrl ||
      this.activeOtaSourceBaseUrl ||
      candidates[0] ||
      window.location.origin;

    // Gentle visual progress floor while updating Service Worker & local Cache Storage
    let smoothTimer: number | null = window.setInterval(() => {
      if (this.state.progress < 88) {
        this.setState({ progress: Math.min(88, this.state.progress + 10) });
      }
    }, 150);

    try {
      if (this.swRegistration) {
        await this.swRegistration.update().catch(() => {});
        if (this.swRegistration.waiting) {
          try {
            this.swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
          } catch {}
          await new Promise((r) => setTimeout(r, 150));
        }
      }

      const swResult = await this.refreshCacheViaSw(assetUrls, preferredSourceBase);
      if (!swResult.handled || !swResult.updatedHtml) {
        await this.refreshCacheDirectly(assetUrls, preferredSourceBase);
      }

      // Fetch latest version.json one final time with no-store to persist exact buildTime
      let nextBuildTime = this.state.latestInfo?.buildTime || '';
      const latestRemote = await this.fetchVersionFromBase(preferredSourceBase);
      if (latestRemote && typeof latestRemote.buildTime === 'string' && latestRemote.buildTime.trim()) {
        nextBuildTime = latestRemote.buildTime.trim();
      }

      if (nextBuildTime) {
        try {
          localStorage.setItem(APP_BUILD_TIME_STORAGE_KEY, nextBuildTime);
        } catch {}
      }

      if (smoothTimer !== null) {
        window.clearInterval(smoothTimer);
        smoothTimer = null;
      }

      this.setState({ progress: 100 });
      await new Promise((r) => setTimeout(r, 420));
      // Strictly in-app internal hard reload with ?v=timestamp — zero external browser launched & user data preserved
      this.forceHardReloadWithCacheBust();
    } catch {
      if (smoothTimer !== null) window.clearInterval(smoothTimer);
      if (this.state.latestInfo?.buildTime) {
        try {
          localStorage.setItem(APP_BUILD_TIME_STORAGE_KEY, this.state.latestInfo.buildTime);
        } catch {}
      }
      this.setState({ progress: 100 });
      this.forceHardReloadWithCacheBust();
    }
  }
}

export const appAutoUpdater = new AppAutoUpdateManager();

export function registerPwaAutoUpdate(): void {
  appAutoUpdater.register();
}
