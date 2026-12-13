// Selene Cue web app: keeps working with no internet once it has been opened.
const CACHE = 'selene-cue-v2';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'engine.js', 'web-shim.js', 'manifest.webmanifest', 'icon.png', 'icon-192.png', 'icon-512.png', 'fonts/Inter.woff2', 'fonts/Sora.woff2'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
// network first (so updates arrive), cache when offline
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
