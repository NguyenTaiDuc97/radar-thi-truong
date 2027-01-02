// Serve fresh HTML first when online (bypass Safari HTTP cache on iOS PWA), falling back to cache offline.
const CACHE = 'radar-tt-v65';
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
  if (u.origin !== location.origin || u.pathname.endsWith('data.json') || u.pathname.endsWith('-live.json')) return;
  const isDoc = e.request.mode === 'navigate' || u.pathname.endsWith('/') || u.pathname.endsWith('.html');
  if (isDoc) {
    e.respondWith((async () => {
      try {
        const fresh = await fetch(new Request(e.request.url, { cache: 'reload' }));
        if (fresh && fresh.ok) {
          caches.open(CACHE).then((c) => c.put(e.request, fresh.clone())).catch(() => {});
          return fresh;
        }
      } catch {}
      return (await caches.match(e.request)) || fetch(e.request);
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
