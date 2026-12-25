const CACHE_NAME = "shiyebiji-pwa-v1.13.1";
const CORE_ASSETS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./style.css",
  "./canvas.css",
  "./home-variants.css",
  "./paper-renderer.css",
  "./appearance.css",
  "./minimap.css",
  "./voice.css",
  "./floating-ui.css",
  "./paper-ink-editor.css",
  "./paper-links.css",
  "./paper-controls.css",
  "./home-minimal.css",
  "./text-style.css",
  "./agent-panel.css",
  "./image-refs.css",
  "./assets/icons.js",
  "./assets/tool-icons.js",
  "./assets/apple-touch-icon.png",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./paper-renderer.js",
  "./media-store.js",
  "./app.js",
  "./canvas.js",
  "./text-style.js",
  "./paper-ink-editor.js",
  "./paper-links.js",
  "./paper-controls.js",
  "./voice.js",
  "./appearance.js",
  "./minimap.js",
  "./agent-panel.js",
  "./image-refs.js",
];

self.addEventListener("install", event => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then(cache => cache.addAll(CORE_ASSETS))
      .then(() => self.skipWaiting())
      .catch(() => self.skipWaiting())
  );
});

self.addEventListener("activate", event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", event => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Network-first with 3.5s weak-network timeout so mobile offline/stalled connections fall back to cache promptly;
  // only navigate requests fall back to index.html so missing subresources never return HTML.
  event.respondWith((async () => {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    try {
      const resp = await fetch(req, { cache: "no-cache", signal: ctrl.signal });
      clearTimeout(timer);
      if (resp && resp.ok && resp.type === "basic") {
        const copy = resp.clone();
        caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {});
      }
      return resp;
    } catch {
      clearTimeout(timer);
      const hit = await caches.match(req);
      if (hit) return hit;
      if (req.mode === "navigate") {
        const fallbackDoc = await caches.match("./index.html");
        if (fallbackDoc) return fallbackDoc;
      }
      return Response.error();
    }
  })());
});
