// Serve cached pages immediately when available, refresh them in the background, and fall back offline.
const CACHE = 'radar-tt-v38';
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['./manifest.json', './icon.svg', './apple-touch-icon.png', './icon-192.png']).catch(() => {})));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || u.pathname.endsWith('data.json')) return;
  const isDoc = e.request.mode === 'navigate' || u.pathname.endsWith('/') || u.pathname.endsWith('.html');
  if (isDoc) {
    const cachedPage = caches.match(e.request);
    const freshPage = fetch(new Request(e.request.url, { cache: 'no-cache' })).then(async (r) => {
      if (r.ok) await caches.open(CACHE).then((c) => c.put(e.request, r.clone()));
      return r;
    });
    e.waitUntil(freshPage.then(() => {}).catch(() => {}));
    e.respondWith((async () => {
      const cached = await cachedPage;
      if (cached) {
        freshPage.catch(() => {});
        return cached;
      }
      return freshPage.catch(() => caches.match(e.request));
    })());
    return;
  }
  e.respondWith(
    fetch(e.request).then((r) => {
      if (r.ok) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
      return r;
    }).catch(() => caches.match(e.request))
  );
});
