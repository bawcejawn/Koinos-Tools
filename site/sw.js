// Koinos Tools as an app (item 128): the offline copy. Registered by assets/install.js on every page.
//
// - Online, every page and file comes fresh from the site (network first), so tools never show stale data;
//   a copy of what you opened is kept for when there is no internet.
// - Only this site's own GET requests are touched. Never: other sites (nodes, wallets), the preview add-on
//   that other apps load (sign-preview/), the picture book's forwarding page (book/), or anything not OK.
// - The copy is used ONLY when the device is offline, never on a passing network error, and the page then says
//   "saved copy" (assets/install.js). Data files (.json) are never kept, so lists and chain numbers are never old.
// - Nothing private goes in the copy: pages are kept without their ?query (Pay me link contents stay out);
//   wallets keep public addresses in localStorage, never in requests. Our own cache only, at most 300 files.
const CACHE = 'koinos-tools-v1';
const SKIP = ['sign-preview/', 'book/'];
const scopePath = new URL(self.registration?.scope ?? self.location.href).pathname;

const LIMIT = 300; // most files kept; the oldest go first

/** Should this request use the offline copy? (Same site, GET, inside the scope, not a skipped folder, not data.) */
function handles(request) {
  if (request.method !== 'GET') return false;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(scopePath)) return false;
  const rest = url.pathname.slice(scopePath.length);
  if (SKIP.some((s) => rest.startsWith(s)) || rest === 'sw.js') return false;
  // Data files (lists, chain memory, weekly numbers) refresh often: never kept, so never shown old.
  if (rest.endsWith('.json')) return false;
  // Pages are the same whatever their ?query (it holds link contents, like a Pay me link): kept by path only.
  // Other files with a ?query are not kept.
  return request.mode === 'navigate' || url.search === '';
}

/** The key a request is kept under: pages without their ?query and #part, so link contents are never stored. */
function keyOf(request) {
  const url = new URL(request.url);
  url.search = '';
  url.hash = '';
  return url.href;
}

/** Only from our own copy (the origin is shared with other sites), only when the device is offline. */
async function saved(request) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(keyOf(request));
  if (hit) return hit;
  return request.mode === 'navigate' ? cache.match(new URL('offline.html', self.registration.scope).href) : undefined;
}

async function keep(request, response) {
  const cache = await caches.open(CACHE);
  await cache.put(keyOf(request), response);
  const keys = await cache.keys();
  for (const old of keys.slice(0, Math.max(0, keys.length - LIMIT))) await cache.delete(old);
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
    if (response.status === 200 && response.type === 'basic') event.waitUntil(keep(request, response.clone()));
    return response;
  }).catch(async (error) => {
    // A brief network error while online must never mix an old file into a fresh page: only when offline.
    if (self.navigator.onLine !== false) throw error;
    return (await saved(request)) ?? Response.error();
  }));
});

// For the tests (tools/installable-app/test): the same rules as above, without a browser.
self.__koinosToolsSw = { CACHE, SKIP, FIRST, LIMIT, handles, keyOf };
