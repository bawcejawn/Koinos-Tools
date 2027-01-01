// Operation Beach Legend as an app: a copy of its own few files, so it opens without internet.
// Online, every file comes fresh from the site; the copy is used only when the network fails. It touches nothing
// outside its own folder and holds nothing private (progress is in localStorage, never in a request).
const CACHE = 'beach-legend-v1';
const FILES = ['./', 'style.css', 'app.js', 'app.webmanifest', 'icon.svg', 'icon-192.png', 'apple-touch-icon.png'];
const urls = FILES.map((f) => new URL(f, self.registration.scope).href);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(urls)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith('beach-legend-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const key = request.url.split(/[?#]/)[0];
  if (request.method !== 'GET' || !urls.includes(key)) return;
  event.respondWith(fetch(request).then((response) => {
    if (response.status === 200 && response.type === 'basic') {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(key, copy)));
    }
    return response;
  }).catch(async (error) => {
    const hit = await (await caches.open(CACHE)).match(key);
    if (hit) return hit;
    throw error;
  }));
});
