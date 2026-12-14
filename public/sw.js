// Offline support for the app shell. API calls always go to the network.
const CACHE = 'byggkompis-v2';
const SHELL = ['/', '/index.html', '/styles.css', '/js/app.js', '/js/api.js', '/js/store.js', '/js/images.js',
  '/js/speech.js', '/js/document.js', '/shared/quantities.js', '/shared/invoice.js', '/shared/pricing.js', '/shared/validate.js', '/js/sign.js', '/sign.html', '/icons/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/') || url.pathname.startsWith('/s/')) return;
  // Network first so updates show up immediately; cache as offline fallback.
  e.respondWith(fetch(e.request).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match('/index.html'))));
});
