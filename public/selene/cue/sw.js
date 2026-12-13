// Selene Cue web app: keeps working with no internet once it has been opened.
const CACHE = 'selene-cue-v24';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'engine.js', 'web-shim.js', 'manifest.webmanifest', 'icon.png', 'icon-192.png', 'icon-512.png', 'fonts/Inter.woff2', 'fonts/Sora.woff2',
  'library/christmas/church-bell.m4a', 'library/christmas/deck-the-halls.m4a', 'library/christmas/drum-roll--crash.m4a', 'library/christmas/fireplace-loop.m4a', 'library/christmas/hand-bell.m4a', 'library/christmas/jingle-bells.m4a', 'library/christmas/joy-to-the-world.m4a', 'library/christmas/magic-sparkle.m4a', 'library/christmas/santa-arrives.m4a', 'library/christmas/silent-night.m4a', 'library/christmas/sleigh-bell-shake.m4a', 'library/christmas/sleigh-bells-loop.m4a', 'library/christmas/ta-da-chimes.m4a', 'library/christmas/twinkle.m4a', 'library/christmas/we-wish-you-a-merry-christmas.m4a', 'library/christmas/winter-wind-loop.m4a', 'library/effects/air-horn.m4a', 'library/effects/applause.m4a', 'library/effects/ba-dum-tss.m4a', 'library/effects/boom.m4a', 'library/effects/car-horn.m4a', 'library/effects/correct-ding.m4a', 'library/effects/countdown-3-2-1.m4a', 'library/effects/drum-roll--crash.m4a', 'library/effects/fanfare.m4a', 'library/effects/gong.m4a', 'library/effects/riser.m4a', 'library/effects/sad-trombone.m4a', 'library/effects/siren.m4a', 'library/effects/whistle.m4a', 'library/effects/whoosh.m4a', 'library/effects/wrong-buzzer.m4a', 'library/library.json'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
// network first (so updates arrive), cache when offline
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(fetch(e.request).then((r) => { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); return r; }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
