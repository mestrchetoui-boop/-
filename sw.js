/* KORG & Yamaha Pro — 100% Offline-First & In-App OTA Service Worker */
const CACHE_NAME = 'korg-pro-offline-v1';
let SW_BUILD_TAG = '2026-12-09T112039147Z';
const DEFAULT_OTA_BASE_URL = 'https://mestrchetoui-boop.github.io/Korg-stage-pro';

// Core app shell & assets (automatically enriched with all built dist/* chunks during vite build)
const PRECACHE_URLS = [
  "/",
  "/index.html",
  "/apple-touch-icon.png",
  "/assets/aistudio/IMG_1037_caa11b40.png",
  "/assets/aistudio/IMG_1315_bea388ab.png",
  "/assets/aistudio/IMG_1316_7c0296d5.png",
  "/assets/aistudio/IMG_1456_0477f091.png",
  "/assets/aistudio/IMG_1457_3025fbf5.png",
  "/favicon.ico",
  "/icon.png",
  "/manifest.json"
];

function isBypassVersionRequest(url) {
  return url.pathname.endsWith('/version.json') || url.pathname === 'version.json';
}

function isSameOriginAsset(url) {
  return url.origin === self.location.origin;
}

function isValidOtaHtml(htmlText) {
  return (
    typeof htmlText === 'string' &&
    htmlText.length > 400 &&
    htmlText.includes('<div id="root"') &&
    htmlText.includes('</html>')
  );
}

function extractRelativeAssetsFromHtml(htmlText) {
  const discovered = [];
  if (typeof htmlText !== 'string' || !htmlText) return discovered;
  const regex = /<(?:script|link)\b[^>]*(?:src|href)=["']([^"']+)["']/gi;
  let match;
  while ((match = regex.exec(htmlText)) !== null) {
    const raw = (match[1] || '').trim();
    if (!raw || raw.startsWith('data:') || raw.startsWith('http://') || raw.startsWith('https://')) {
      continue;
    }
    const normalized = '/' + raw.replace(/^\.?\//, '');
    if (!normalized.endsWith('/version.json') && !normalized.startsWith('/src/')) {
      discovered.push(normalized);
    }
  }
  return discovered;
}

function normalizeRemoteUrl(sourceBaseUrl, relPath) {
  const cleanBase = String(sourceBaseUrl || self.location.origin).replace(/\/+$/, '');
  const cleanRel = '/' + String(relPath || '/').replace(/^\/+/, '');
  return cleanBase + cleanRel;
}

function isCodeAssetUrl(urlString) {
  try {
    const parsed = new URL(urlString, self.location.origin);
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
 * Purges ONLY HTML/JS/CSS code cache entries & stale cache buckets.
 * Strictly NEVER touches localStorage or IndexedDB user data.
 */
async function purgeCodeOnlyCache() {
  try {
    const cache = await caches.open(CACHE_NAME);
    const requests = await cache.keys();
    await Promise.all(
      requests.map((req) => (isCodeAssetUrl(req.url) ? cache.delete(req) : Promise.resolve(false)))
    );
  } catch {}
  try {
    const allCaches = await caches.keys();
    await Promise.all(
      allCaches
        .filter((k) => k !== CACHE_NAME)
        .map((k) => caches.delete(k))
    );
  } catch {}
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    (async () => {
      try {
        const cache = await caches.open(CACHE_NAME);
        const scopeBase = self.registration ? self.registration.scope : self.location.origin + '/';
        await Promise.all(
          PRECACHE_URLS.map(async (assetUrl) => {
            try {
              const rel = assetUrl === '/' ? './' : assetUrl.replace(/^\/+/, '');
              const scopedUrl = new URL(rel, scopeBase).href;
              const req = new Request(scopedUrl, { cache: 'reload' });
              const res = await fetch(req);
              if (res && res.ok) {
                await cache.put(scopedUrl, res.clone());
              }
            } catch {
              // Ignore missing optional assets offline
            }
          })
        );
      } catch {}
    })()
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      try {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter((key) => key !== CACHE_NAME)
            .map((oldKey) => caches.delete(oldKey))
        );
      } catch {}
      await self.clients.claim();
    })()
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!request || request.method !== 'GET') return;

  let url;
  try {
    url = new URL(request.url);
  } catch {
    return;
  }

  if (!url.protocol.startsWith('http')) return;

  // Never cache version.json — always bypass cache cleanly
  if (isBypassVersionRequest(url)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  if (!isSameOriginAsset(url)) return;

  // Never intercept AI Studio dev preview origins so Vite CSS/JS modules stay fresh
  if (url.hostname.startsWith('ais-dev-')) {
    return;
  }

  // Skip Vite dev HMR / internal endpoints so development mode never gets stale modules
  if (
    url.pathname.startsWith('/@vite') ||
    url.pathname.startsWith('/@react-refresh') ||
    url.pathname.startsWith('/@id/') ||
    url.pathname.startsWith('/src/') ||
    url.pathname.startsWith('/node_modules/')
  ) {
    return;
  }

  // Navigation requests (SPA HTML shell): Network-first when cache-busted (?v=), else offline-first Cache-First
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        const cache = await caches.open(CACHE_NAME);
        const scopeBase = self.registration ? self.registration.scope : self.location.origin + '/';
        const scopedIndex = new URL('index.html', scopeBase).href;
        const scopedRoot = new URL('./', scopeBase).href;
        const forceNetwork = url.searchParams.has('v');

        if (forceNetwork) {
          try {
            const freshRes = await fetch(request, { cache: 'no-store' });
            if (freshRes && freshRes.ok) {
              await cache.put(scopedIndex, freshRes.clone());
              await cache.put(scopedRoot, freshRes.clone());
              await cache.put('/index.html', freshRes.clone());
              await cache.put('/', freshRes.clone());
              return freshRes;
            }
          } catch {
            // Fall through to cached shell if offline
          }
        }

        const cached =
          (await cache.match(scopedIndex)) ||
          (await cache.match(scopedRoot)) ||
          (await cache.match('/index.html')) ||
          (await cache.match('/')) ||
          (await cache.match(request, { ignoreSearch: true }));
        if (cached) {
          return cached;
        }
        try {
          const netRes = await fetch(request);
          if (netRes && netRes.ok) {
            await cache.put(scopedIndex, netRes.clone());
            await cache.put(scopedRoot, netRes.clone());
          }
          return netRes;
        } catch {
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        }
      })()
    );
    return;
  }

  // All other same-origin files (JS, CSS, fonts, images, icons, audio): Offline-first Cache-First
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE_NAME);
      const cached = await cache.match(request, { ignoreSearch: true });
      if (cached) {
        return cached;
      }
      try {
        const netRes = await fetch(request);
        if (netRes && netRes.ok && netRes.type !== 'opaque') {
          await cache.put(request, netRes.clone());
        }
        return netRes;
      } catch {
        return cached || Response.error();
      }
    })()
  );
});

async function refreshAllAppCaches(extraUrls, reportProgress, sourceBaseUrl) {
  const cleanSourceBase =
    typeof sourceBaseUrl === 'string' && /^https?:\/\//i.test(sourceBaseUrl)
      ? sourceBaseUrl.replace(/\/+$/, '')
      : self.location.origin;
  const isCrossOrigin = !cleanSourceBase.startsWith(self.location.origin);
  const fetchMode = isCrossOrigin ? 'cors' : 'same-origin';

  const mainCache = await caches.open(CACHE_NAME);
  let htmlUpdated = false;
  let discoveredAssets = [];

  reportProgress(12);

  // 1. Download fresh index.html from OTA source (GitHub Pages or local origin) and validate before promoting
  try {
    const htmlUrl = normalizeRemoteUrl(cleanSourceBase, '/index.html') + '?t=' + Date.now();
    const htmlRes = await fetch(htmlUrl, {
      method: 'GET',
      mode: fetchMode,
      cache: 'no-store',
    });
    if (htmlRes && htmlRes.ok) {
      const htmlText = await htmlRes.text();
      if (isValidOtaHtml(htmlText)) {
        // Purge ONLY code files (HTML/JS/CSS) after validating fresh payload — keeps localStorage & IndexedDB untouched
        await purgeCodeOnlyCache();
        discoveredAssets = extractRelativeAssetsFromHtml(htmlText);
        const storedHtmlRes = new Response(htmlText, {
          status: 200,
          statusText: 'OK',
          headers: { 'Content-Type': 'text/html; charset=utf-8' },
        });
        const scopeBase = self.registration ? self.registration.scope : self.location.origin + '/';
        await mainCache.put(new URL('index.html', scopeBase).href, storedHtmlRes.clone());
        await mainCache.put(new URL('./', scopeBase).href, storedHtmlRes.clone());
        await mainCache.put('/index.html', storedHtmlRes.clone());
        await mainCache.put('/', storedHtmlRes.clone());
        htmlUpdated = true;
      }
    }
  } catch {
    // Keep existing local cache intact if remote HTML fetch fails
  }

  reportProgress(38);

  // 2. Download all remaining assets (manifest, icons, bundled scripts/styles) from OTA source
  const assetList = Array.from(
    new Set([
      ...PRECACHE_URLS,
      ...(Array.isArray(extraUrls) ? extraUrls : []),
      ...discoveredAssets,
    ])
  ).filter((u) => {
    if (typeof u !== 'string') return false;
    if (u === '/' || u === '/index.html' || u.endsWith('/version.json')) return false;
    return u.startsWith('/');
  });

  const total = Math.max(1, assetList.length);
  let done = 0;

  for (const relPath of assetList) {
    try {
      const remoteAssetUrl = normalizeRemoteUrl(cleanSourceBase, relPath);
      const res = await fetch(remoteAssetUrl, {
        method: 'GET',
        mode: fetchMode,
        cache: 'no-store',
      });
      if (res && res.ok && res.type !== 'opaque') {
        const scopeBase = self.registration ? self.registration.scope : self.location.origin + '/';
        const scopedAssetUrl = new URL(relPath.replace(/^\/+/, ''), scopeBase).href;
        await mainCache.put(scopedAssetUrl, res.clone());
        if (scopedAssetUrl !== new URL(relPath, self.location.origin).href) {
          await mainCache.put(relPath, res.clone());
        }
      }
    } catch {
      // Skip optional assets cleanly without breaking offline cache
    }
    done++;
    reportProgress(Math.min(96, 38 + Math.round((done / total) * 58)));
  }

  // Clean up any stale cache buckets while keeping CACHE_NAME intact
  try {
    const allCaches = await caches.keys();
    await Promise.all(
      allCaches
        .filter((k) => k !== CACHE_NAME)
        .map((k) => caches.delete(k))
    );
  } catch {}

  reportProgress(100);
  return htmlUpdated;
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  if (data.type === 'SKIP_WAITING') {
    self.skipWaiting();
    return;
  }

  if (data.type === 'PURGE_CODE_CACHE') {
    const port = event.ports && event.ports[0];
    event.waitUntil(
      (async () => {
        await purgeCodeOnlyCache();
        if (port) {
          try {
            port.postMessage({ type: 'CODE_CACHE_PURGED', buildTag: SW_BUILD_TAG });
          } catch {}
        }
      })()
    );
    return;
  }

  if (data.type === 'REFRESH_CACHE') {
    const port = event.ports && event.ports[0];
    const notify = (payload) => {
      if (port) {
        try {
          port.postMessage(payload);
        } catch {}
      }
    };

    const sourceBaseUrl =
      typeof data.sourceBaseUrl === 'string' && data.sourceBaseUrl.trim()
        ? data.sourceBaseUrl.trim()
        : DEFAULT_OTA_BASE_URL;

    event.waitUntil(
      (async () => {
        try {
          const updatedHtml = await refreshAllAppCaches(
            data.urls || [],
            (pct) => {
              notify({ type: 'CACHE_PROGRESS', progress: pct });
            },
            sourceBaseUrl
          );
          await self.skipWaiting();
          await self.clients.claim();
          notify({ type: 'CACHE_DONE', progress: 100, updatedHtml });
        } catch {
          notify({ type: 'CACHE_DONE', progress: 100, updatedHtml: false });
        }
      })()
    );
  }
});
