var V = "foras-v3";
var SHELL = ["./", "./index.html", "./manifest.webmanifest", "./icon-192.png", "./icon-512.png", "./icon-180.png", "./icon-maskable-512.png"];

self.addEventListener("install", function (e) {
  e.waitUntil(caches.open(V).then(function (c) { return c.addAll(SHELL); }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener("activate", function (e) {
  e.waitUntil(caches.keys().then(function (keys) {
    return Promise.all(keys.filter(function (k) { return k !== V; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener("fetch", function (e) {
  var req = e.request;
  if (req.method !== "GET") return;
  var url = new URL(req.url);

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
