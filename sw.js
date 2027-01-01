/* Foras service worker.
 *
 * Two rules, in this order:
 *   1. feed.json and version.json are NETWORK-FIRST. They are only ever read
 *      from the cache when the network fails. A stale opportunity list is worse
 *      than no offline support.
 *   2. Everything else is the app shell: cached per build, so the site opens
 *      offline. The cache name carries the build id, so a new build always
 *      starts from an empty cache instead of serving yesterday's JavaScript.
 *
 * 2cb9c5ed5d8a is replaced by tool/web_build.sh on every build.
 */
const BUILD = '2cb9c5ed5d8a';
const SHELL = 'foras-shell-' + BUILD;
const DATA = 'foras-data-' + BUILD;

const SHELL_URLS = [
  './',
  'index.html',
  'main.dart.js',
  'flutter.js',
  'flutter_bootstrap.js',
  'manifest.json',
  'favicon.png',
  'version.json',
  'assets/AssetManifest.bin',
  'assets/AssetManifest.bin.json',
  'assets/FontManifest.json',
  'assets/NOTICES',
  'assets/assets/fonts/Cairo-Regular.ttf',
  'assets/assets/fonts/Cairo-SemiBold.ttf',
  'assets/assets/fonts/Cairo-Bold.ttf',
  'assets/fonts/MaterialIcons-Regular.otf',
  'assets/shaders/ink_sparkle.frag',
  'assets/shaders/stretch_effect.frag',
  'icons/Icon-180.png',
  'icons/Icon-192.png',
  'icons/Icon-512.png',
  'icons/Icon-maskable-512.png'
];

const DATA_FILES = ['/feed.json', '/version.json'];

function isDataRequest(url) {
  return DATA_FILES.some((p) => url.pathname.endsWith(p));
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // allSettled: one missing optional file must not stop the whole install.
    await Promise.allSettled(SHELL_URLS.map((u) => cache.add(new Request(u, { cache: 'no-store' }))));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL, DATA]);
    const names = await caches.keys();
    await Promise.all(names.map((n) => (keep.has(n) ? null : caches.delete(n))));
    await self.clients.claim();
  })());
});

/** Network first, cache only as a fallback. Used for the feed and the version file. */
async function networkFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  try {
    const fresh = await fetch(request, { cache: 'no-store' });
    if (fresh && (fresh.ok || fresh.type === 'opaque')) {
      cache.put(request, fresh.clone()).catch(() => {});
    }
    return fresh;
  } catch (err) {
    const hit = await cache.match(request, { ignoreSearch: true });
    if (hit) return hit;
    throw err;
  }
}

/** Cache first, refreshed in the background. Used for the app shell and CanvasKit. */
async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(request, { ignoreSearch: true });
  if (hit) return hit;
  const fresh = await fetch(request);
  if (fresh && (fresh.ok || fresh.type === 'opaque')) {
    cache.put(request, fresh.clone()).catch(() => {});
  }
  return fresh;
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // The feed and the version file: always try the network first.
  if (isDataRequest(url)) {
    event.respondWith(networkFirst(request, DATA));
    return;
  }

  // A page load: try the network, fall back to the cached shell when offline.
  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL);
      try {
        const fresh = await fetch(request);
        if (fresh && fresh.ok) cache.put('index.html', fresh.clone()).catch(() => {});
        return fresh;
      } catch (err) {
        const shell = (await cache.match('index.html')) || (await cache.match('./'));
        if (shell) return shell;
        throw err;
      }
    })());
    return;
  }

  // Same origin: the build is immutable between builds, the cache name proves it.
  if (url.origin === self.location.origin) {
    event.respondWith(cacheFirst(request, SHELL));
    return;
  }

  // Cross origin (CanvasKit from gstatic): cache for offline, never block on it.
  event.respondWith(cacheFirst(request, SHELL).catch(() => fetch(request)));
});
