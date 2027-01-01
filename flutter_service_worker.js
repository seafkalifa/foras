// Retiring service worker.
//
// Flutter's build still emits a cache-first service worker even with
// --pwa-strategy=none, and a cache-first worker pins returning visitors to the
// build they first saw. This file replaces it: it clears every cache, removes
// itself, and reloads the open tabs so they pick up the current build. The
// loader no longer registers it (see tool/build-web.sh), so it only ever runs
// to retire an old one.
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    try {
      const keys = await caches.keys();
      await Promise.all(keys.map(function (k) { return caches.delete(k); }));
    } catch (e) {}
    try {
      await self.registration.unregister();
    } catch (e) {}
    try {
      const clients = await self.clients.matchAll({ type: 'window' });
      clients.forEach(function (c) {
        try { c.navigate(c.url); } catch (e) {}
      });
    } catch (e) {}
  })());
});
