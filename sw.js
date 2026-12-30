// Opens instantly from the saved copy, then refreshes it for next time.
const CACHE = 'farspeed-v4', BRAIN = 'farspeed-brain-1';
const FILES = ['./', 'style.css', 'app.js', 'tracker.js', 'lock.js', 'lens.js', 'demo.js', 'recognizer.js', 'manifest.webmanifest',
  'fonts/oxanium.woff2', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
// Large and never edited in place: saved once, separately, so app updates stay small.
const BIG = ['vision_bundle.mjs', 'vision_wasm_module_internal.js', 'vision_wasm_module_internal.wasm', 'efficientdet_lite0.tflite'];
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', (e) => e.waitUntil(caches.keys()
  .then((ks) => Promise.all(ks.filter((k) => k.startsWith('farspeed-') && k !== CACHE && k !== BRAIN).map((k) => caches.delete(k))))
  .then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  const big = BIG.some((f) => url.pathname.endsWith(`/vendor/${f}`));
  e.respondWith(caches.open(big ? BRAIN : CACHE).then(async (c) => {
    const hit = await c.match(e.request, { ignoreSearch: true });
    if (hit && big) return hit;
    const net = fetch(e.request).then((r) => { if (r.status === 200) e.waitUntil(c.put(e.request, r.clone())); return r; });
    if (!hit) return net;
    e.waitUntil(net.catch(() => {}));
    return hit;
  }));
});
