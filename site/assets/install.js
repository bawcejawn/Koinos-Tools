// Koinos Tools as an app (item 128). Loaded by shell.js on every page of the site:
//  - adds the app's manifest and iPhone icon to the page, so phones offer "Install" / "Add to Home Screen";
//  - registers the offline copy (../sw.js): online, pages always come fresh; offline, pages you opened still open;
//  - keeps the browser's install prompt for the "Install the hub as an app" page (installNow()).
// Nothing here reads a wallet, a node or anything private.

export const MANIFEST = new URL('../app.webmanifest', import.meta.url).href;
export const SW = new URL('../sw.js', import.meta.url).href;
export const SCOPE = new URL('../', import.meta.url).href;

export const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let deferred = null;
const waiting = new Set();
export const canPrompt = () => Boolean(deferred);
/** Calls fn when the browser says it can install (now, if it already did). */
export function onInstallable(fn) {
  if (deferred) fn();
  waiting.add(fn);
}

/** Shows the browser's own install box. Returns 'accepted', 'dismissed' or 'unavailable'. */
export async function installNow() {
  if (!deferred) return 'unavailable';
  const prompt = deferred;
  deferred = null;
  await prompt.prompt();
  return (await prompt.userChoice).outcome;
}

/** The few taps for browsers without an install box. */
export function installSteps(apple) {
  return apple
    ? ['In Safari, tap Share (the square with an arrow up).', 'Scroll down and tap "Add to Home Screen".', 'Tap "Add". Koinos Tools is on your home screen.']
    : ['Open the browser menu (⋮ or ☰, top right).', 'Tap "Install app" or "Add to Home screen".', 'Tap "Install". Koinos Tools is on your home screen.'];
}

function addLink(rel, href) {
  if (document.querySelector(`link[rel="${rel}"]`)) return;
  const link = document.createElement('link');
  link.rel = rel;
  link.href = href;
  document.head.append(link);
}

let started = false;
export function startApp() {
  if (started) return;
  started = true;
  addLink('manifest', MANIFEST);
  addLink('apple-touch-icon', new URL('apple-touch-icon.png', import.meta.url).href);
  offlineNote();
  addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferred = event;
    for (const fn of waiting) fn();
  });
  const safeOrigin = location.protocol === 'https:' || ['127.0.0.1', 'localhost'].includes(location.hostname);
  // Browser tests (navigator.webdriver) answer the page's requests themselves; an offline copy would get in their
  // way, so it is off there unless the test asks for it (the installable-app tests do).
  const automated = navigator.webdriver && !globalThis.__koinosToolsSwTest;
  if ('serviceWorker' in navigator && safeOrigin && !automated) {
    navigator.serviceWorker.register(SW, { scope: SCOPE }).catch(() => { /* the site still works online */ });
  }
}

// Offline, pages come from the saved copy: say so, plainly, at the top of the page.
function offlineNote() {
  const show = () => {
    let note = document.getElementById('offline-note');
    if (navigator.onLine) return note?.remove();
    if (note) return;
    note = document.createElement('p');
    note.id = 'offline-note';
    note.className = 'notice';
    note.setAttribute('role', 'status');
    note.textContent = '📶 No internet: this is the saved copy of this page. Tools that read the chain or send need internet.';
    document.body.prepend(note);
  };
  addEventListener('online', show);
  addEventListener('offline', show);
  show();
}

/** How many saved files the offline copy holds (0 when none). */
export async function savedCount() {
  if (!('caches' in globalThis)) return 0;
  let n = 0;
  for (const name of await caches.keys()) if (name.startsWith('koinos-tools-')) n += (await (await caches.open(name)).keys()).length;
  return n;
}

/** Deletes the offline copy. It fills again as you open pages. */
export async function clearSaved() {
  if (!('caches' in globalThis)) return;
  for (const name of await caches.keys()) if (name.startsWith('koinos-tools-')) await caches.delete(name);
}
