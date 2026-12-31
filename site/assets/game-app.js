// A game as an app on a phone (docs/game-apps.md). Loaded before the game's own script on every play page. In a plain browser visit it
// does nothing. Opened from its icon it keeps the whole game on the phone, so it opens at once and without internet, and it takes a
// newly published version by itself: straight away when nobody has touched the game yet, otherwise the next time it is opened.

const shell = globalThis.GameShell; // the Android app's own helper (tools/game-apps/android), nowhere else
const installed = () => Boolean(shell) || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const AWAY_MS = 10 * 60_000;

const opened = location.hash; // a friend's dare: some games take it out of the address once read
let touched = false;
let waiting = false; // a new version is on the phone
let hiddenAt = 0;

function fresh() {
  waiting = true;
  if (touched) return;
  history.replaceState(null, '', location.pathname + (location.hash || opened));
  location.reload();
}

if (installed()) {
  document.documentElement.classList.add('is-app');
  for (const type of ['pointerdown', 'keydown']) addEventListener(type, () => { touched = true; }, { capture: true, passive: true });
  // Android's page view has no share sheet of its own.
  if (shell && typeof navigator.share !== 'function') {
    navigator.canShare = (what) => !what?.files || (what.files.length === 1 && typeof shell.shareFile === 'function' && /^[\w-]+\.(mp4|webm|png)$/.test(what.files[0].name));
    navigator.share = async (what) => {
      const file = what?.files?.[0];
      if (!file) { shell.share([what?.text, what?.url].filter(Boolean).join(' ')); return; }
      const text = await new Promise((done, failed) => {
        const reader = new FileReader();
        reader.onload = () => done(String(reader.result).split(',')[1]);
        reader.onerror = () => failed(reader.error);
        reader.readAsDataURL(file);
      });
      if (!shell.shareFile(file.name, text)) throw new Error('not shared');
    };
  }
  let look = () => {};
  if (shell) {
    globalThis.gameAppFresh = fresh; // the app calls it once a new version is on the phone
    look = () => shell.look();
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => { if (e.data === 'fresh') fresh(); });
    look = () => { navigator.serviceWorker.ready.then((r) => r.active?.postMessage('look')).catch(() => { /* no copy kept */ }); };
    navigator.serviceWorker.register('sw.js').then(look).catch(() => { /* the game still works online */ });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (!hiddenAt || Date.now() - hiddenAt < AWAY_MS) return;
    touched = false; // back after a while: a new version may start now
    if (waiting) fresh(); else look();
  });
}
