// The copy of one game kept on a phone (each game's play/sw.js names the game and loads this). Only the files on that game's list
// (lib/game-apps/<id>.json, made by the build) are kept, always as one whole checked version, never a mix of old and new.
/* global GAME */
const ROOT = new URL('../../', self.location.href).href;
const NAME = `game-app-${GAME}-`; // not "koinos-tools-": the hub's own copy cleans those up
const LIST = `${ROOT}lib/game-apps/${GAME}.json`;
const PATH = /^[a-z0-9-]+(\/[a-zA-Z0-9._-]+)+$/;
// A folder's page is asked for by its folder: some hosts send /index.html on to it.
const address = (file) => ROOT + file.replace(/(^|\/)index\.html$/, '$1');

const hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, '0')).join('');
/** The whole version on this phone, or undefined. A version still being fetched has no "whole" mark. */
async function kept() {
  for (const name of (await caches.keys()).filter((n) => n.startsWith(NAME))) {
    const cache = await caches.open(name);
    if (await cache.match(`${ROOT}whole`)) return { name, cache };
  }
  return undefined;
}

/** Fetches a newly published version. Says whether there is one. Anything odd: keep what we have. */
async function look() {
  const list = await (await fetch(LIST, { cache: 'no-store' })).json();
  const files = Object.entries(list.files ?? {});
  if (list.game !== GAME || !/^[a-f0-9]{16}$/.test(list.version) || !files.length || files.length > 100) return false;
  const old = await kept();
  const name = NAME + list.version;
  if (old?.name === name) return false;
  await caches.delete(name);
  const cache = await caches.open(name);
  try {
    await Promise.all(files.map(async ([file, sum]) => {
      if (!PATH.test(file) || file.includes('..')) throw new Error(file);
      const r = await fetch(address(file), { cache: 'no-store' });
      if (r.status !== 200 || hex(await crypto.subtle.digest('SHA-256', await r.clone().arrayBuffer())) !== sum) throw new Error(file);
      await cache.put(address(file), r);
    }));
  } catch (e) {
    await caches.delete(name);
    throw e;
  }
  await cache.put(`${ROOT}whole`, new Response('yes'));
  if (old) await caches.delete(old.name);
  return Boolean(old);
}
let looking = null;
/** 'fresh' (told to every open window of this game, whoever asked), 'same' or 'failed'. */
const lookOnce = () => {
  looking ??= look().then(async (isNew) => {
    if (!isNew) return 'same';
    for (const c of await self.clients.matchAll({ includeUncontrolled: true })) if (c.url.startsWith(`${ROOT}${GAME}/play/`)) c.postMessage('fresh');
    return 'fresh';
  }).catch(() => 'failed').finally(() => { looking = null; });
  return looking;
};

self.addEventListener('install', (e) => e.waitUntil(lookOnce().then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));
self.addEventListener('message', (e) => {
  if (e.data !== 'look') return;
  e.waitUntil(lookOnce().then((found) => { if (found !== 'fresh') e.source?.postMessage(found); }));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || !url.href.startsWith(ROOT)) return;
  e.respondWith((async () => {
    const hit = await (await kept())?.cache.match(url.origin + url.pathname);
    return hit ?? fetch(e.request);
  })());
});
