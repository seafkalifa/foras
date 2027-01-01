/* Retirement copy for browsers still registered on the old Flutter worker.
 * Same behaviour as sw.js: clear every cache and unregister.
 *
 * This site no longer uses a service worker.
 *
 * The Flutter build fetches everything it needs, and the old hand-written worker
 * served the app shell cache-first — which is how a visitor could stay pinned on
 * an old build indefinitely. So this file is a retirement notice: any browser
 * that still has the previous worker installed fetches this on its next update
 * check, installs it, and it deletes every cache and unregisters itself.
 *
 * Nothing registers this file; it exists only to remove the registration.
 */
self.addEventListener('install', function () {
  self.skipWaiting();
});

self.addEventListener('activate', function (event) {
  event.waitUntil(
    caches.keys()
      .then(function (keys) { return Promise.all(keys.map(function (k) { return caches.delete(k); })); })
      .then(function () { return self.registration.unregister(); })
      .then(function () { return self.clients.matchAll({ type: 'window' }); })
      .then(function (clients) {
        clients.forEach(function (c) { if (c.navigate) c.navigate(c.url); });
      })
  );
});
