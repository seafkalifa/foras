/* Bump BUILD on every deploy: the cache name carries it, so a new deploy
   installs a fresh cache and the activate step wipes every older one. */
var BUILD = "2027-01-01-11";
var V = "foras-" + BUILD;
var SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./icon-180.png", "./icon-maskable-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(V).then(function (c) {
      return Promise.all(SHELL.map(function (u) {
        // cache:"reload" so the shell never comes from a stale HTTP cache
        return fetch(new Request(u, { cache: "reload" })).then(function (r) {
          if (r && r.ok) return c.put(u, r);
        }).catch(function () {});
      }));
    }).then(function () { return self.skipWaiting(); })
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("message", function (e) {
  if (e.data === "skip-waiting" && self.skipWaiting) self.skipWaiting();
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);

  // The feed is always network-first, never served stale.
  if (url.pathname.indexOf("/opportunities/feed.json") !== -1) {
    e.respondWith(
      fetch(req, { cache: "no-store" }).then(function (r) {
        var cp = r.clone();
        caches.open(V).then(function (c) { c.put("feed.json", cp); });
        return r;
      }).catch(function () {
        return caches.open(V).then(function (c) { return c.match("feed.json"); }).then(function (m) {
          return m || new Response('{"items":[],"events":[]}', { headers: { "Content-Type": "application/json" } });
        });
      })
    );
    return;
  }

  // APKs are large; pass them straight through, never into the cache.
  if (/\.apk$/i.test(url.pathname)) return;

  // Pages are network-first so a new deploy shows up on the first load,
  // with the cached shell only as an offline fallback.
  if (req.mode === "navigate") {
    e.respondWith(
      fetch(new Request(req, { cache: "reload" })).then(function (r) {
        var cp = r.clone();
        caches.open(V).then(function (c) { c.put("./index.html", cp); });
        return r;
      }).catch(function () {
        return caches.match("./index.html").then(function (m) { return m || caches.match("./"); });
      })
    );
    return;
  }

  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(req).then(function (m) {
        return m || fetch(req).then(function (r) {
          var cp = r.clone();
          caches.open(V).then(function (c) { c.put(req, cp); });
          return r;
        }).catch(function () { return caches.match("./index.html"); });
      })
    );
  }
});
