const CACHE = "buspilot-eigen-v10";
const SHELL = [
  "./",
  "manifest.json",
  "modus.js",
  "/boord/js/core.js?v=10", "/boord/js/route.js?v=10", "/boord/js/drive.js?v=10", "/boord/js/map.js?v=10", "/boord/js/panels.js?v=10",
  "app.css",
  "/img/bp-180.png", "/img/bp-192.png", "/img/bp-512.png",
  "/img/favicon-32.png", "/img/favicon-16.png",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css",
  "https://unpkg.com/leaflet@1.9.4/dist/leaflet.js",
  "https://unpkg.com/leaflet-rotate@0.2.8/dist/leaflet-rotate.js"
];

self.addEventListener("install", e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.allSettled(SHELL.map(u => c.add(new Request(u, { cache: "reload" }))));
    self.skipWaiting();
  })());
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => (k.startsWith("buspilot-") || k.startsWith("rebootpro-")) && k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);

  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try { return await fetch(req); }
      catch { return (await caches.match("./")) || (await caches.match(req)) || Response.error(); }
    })());
    return;
  }

  if (url.pathname.startsWith("/api/")) return;
  if (url.hostname.endsWith("tile.openstreetmap.org")) return;

  e.respondWith((async () => {
    const cached = await caches.match(req);
    const net = fetch(req).then(r => {
      if (r && r.ok && (url.origin === self.location.origin || url.hostname === "unpkg.com")) {
        caches.open(CACHE).then(c => c.put(req, r.clone())).catch(() => {});
      }
      return r;
    }).catch(() => null);
    return cached || (await net) || Response.error();
  })());
});
