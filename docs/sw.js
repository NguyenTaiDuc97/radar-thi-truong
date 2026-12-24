// Service Worker nhẹ cho PWA: luôn lấy HTML mới nhất (cache: 'no-cache') để không bao giờ kẹt bản giao diện cũ
const CACHE = 'radar-tt-v30';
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
  e.respondWith(
    fetch(isDoc ? new Request(e.request.url, { cache: 'no-cache' }) : e.request).then((r) => {
      if (r.ok && !isDoc) { const cp = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cp)); }
      return r;
    }).catch(() => caches.match(e.request))
  );
});
