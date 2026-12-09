// Koinos Tools as an app (item 128): the offline copy. Registered by assets/install.js on every page.
//
// - Online, every page and file comes fresh from the site (network first), so tools never show stale data;
//   a copy of what you opened is kept for when there is no internet.
// - Only this site's own GET requests are touched. Never: other sites (nodes, wallets), the preview add-on
//   that other apps load (sign-preview/), the picture book's forwarding page (book/), or anything not OK.
// - Nothing private goes in the copy: wallets keep public addresses in localStorage, never in requests.
const CACHE = 'koinos-tools-v1';
const SKIP = ['sign-preview/', 'book/'];
const scopePath = new URL(self.registration?.scope ?? self.location.href).pathname;

/** Should this request use the offline copy? (Same site, GET, inside the scope, not a skipped folder.) */
function handles(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return false;
  const rest = url.pathname.slice(scopePath.length);
  return !SKIP.some((s) => rest.startsWith(s)) && rest !== 'sw.js';
}

// Saved at once, so a page never opened before can still say "No internet" in plain words.
const FIRST = ['offline.html', 'assets/style.css', 'assets/favicon.svg'];
self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => cache.addAll(FIRST.map((f) => new URL(f, self.registration.scope).href)))
    .catch(() => { /* saved later as pages load */ })
    .then(() => self.skipWaiting()));
});
self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys()
    .then((names) => Promise.all(names.filter((n) => n.startsWith('koinos-tools-') && n !== CACHE).map((n) => caches.delete(n))))
    .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (!handles(request)) return;
  event.respondWith(fetch(request).then((response) => {
    if (response.ok && response.type === 'basic') {
      const copy = response.clone();
      event.waitUntil(caches.open(CACHE).then((cache) => cache.put(request, copy)));
    }
    return response;
  }).catch(async () => (await caches.match(request))
    ?? (request.mode === 'navigate' ? (await caches.match(new URL('offline.html', self.registration.scope).href)) ?? Response.error() : Response.error())));
});

// For the tests (tools/installable-app/test): the same rules as above, without a browser.
self.__koinosToolsSw = { CACHE, SKIP, FIRST, handles };
