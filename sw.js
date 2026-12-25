const CACHE_NAME = "shiyebiji-pwa-v1.13.0";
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
  // Network-first so GitHub Pages updates apply immediately when online; fallback to cache offline.
  event.respondWith(
    fetch(req, { cache: "no-cache" })
      .then(resp => {
        if (resp && resp.ok && resp.type === "basic") {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return resp;
      })
      .catch(() => caches.match(req).then(hit => hit || caches.match("./index.html")))
  );
});
