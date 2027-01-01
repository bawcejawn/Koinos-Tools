// A game as an app on a phone (docs/game-apps.md). Loaded before the game's own script on every play page. In a plain browser visit it
// only adds a small "Get the app" link to the result card (to this game's own page, never another game). Opened from its icon it keeps the whole game on the phone, so it opens at once and without internet, and it takes a
// newly published version by itself: straight away when nobody has touched the game yet. Somebody is playing: a yellow "Update"
// button waits, and one tap starts the new version. Tapped any other time, the button looks for one. It never covers a game that is
// being played: it is there before the first tap, on the result card, and (yellow only) when nobody has touched the game for a moment.

const shell = globalThis.GameShell; // the Android app's own helper (tools/game-apps/android), nowhere else
const installed = () => Boolean(shell) || matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const AWAY_MS = 10 * 60_000;
const AGAIN_MS = 60_000; // coming back to the game looks again, at most this often
const ANSWER_MS = 40_000;
const LOOK = 'Check for an update';
const REST_MS = 4000;

const opened = location.hash; // a friend's dare: some games take it out of the address once read
let touched = false;
let waiting = false; // a new version is on the phone
let hiddenAt = 0;
let lookedAt = 0;
let asked = 0; // the person tapped the button and waits for an answer: its timer
let look = () => {};
let button;
let quiet = 0;
let resting = true;
let rest = 0;

function start() {
  history.replaceState('updated', '', location.pathname + (location.hash || opened));
  location.reload();
}

/** The button: 'idle' (only its sign, with words on the card), 'looking', 'ready' (a new version, one tap away), or a word that goes away again. */
function show(state, word) {
  clearTimeout(quiet);
  button.dataset.state = state;
  button.lastElementChild.textContent = word;
  button.setAttribute('aria-label', state === 'ready' ? 'Update to the new version' : word);
  place();
  if (state === 'said') quiet = setTimeout(() => show(waiting ? 'ready' : 'idle', waiting ? 'Update' : LOOK), 3000);
}

/** On the result card when there is one, else in the top corner while nobody plays. */
function place() {
  const over = document.getElementById('dare-over');
  const card = over && !over.hidden ? over.querySelector('.dare-card') : null;
  const at = card ?? document.body;
  if (button.parentNode !== at) at.append(button);
  const { state } = button.dataset;
  button.hidden = !card && !(state === 'idle' ? !touched : state !== 'ready' || resting);
}
function played(e) {
  if (e.target instanceof Node && button.contains(e.target)) return;
  touched = true;
  resting = false;
  clearTimeout(rest);
  rest = setTimeout(() => { resting = true; place(); }, REST_MS);
  place();
}

/** What a look found: 'fresh' (a new version is on the phone), 'same' or 'failed'. */
function looked(found) {
  const wanted = asked;
  clearTimeout(asked);
  asked = 0;
  if (found === 'fresh') waiting = true;
  if (waiting && (wanted || !touched)) start();
  else if (waiting) show('ready', 'Update');
  else if (wanted) show('said', found === 'same' ? 'Newest' : 'No answer');
}

function lookNow() { lookedAt = Date.now(); look(); }

function watchCard() {
  const over = document.getElementById('dare-over');
  if (over) new MutationObserver(place).observe(over, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  place();
}

function addButton() {
  button = document.createElement('button');
  button.type = 'button';
  button.className = 'app-update';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  path.setAttribute('d', 'M20 12a8 8 0 1 1-2.4-5.7M20 3v5h-5');
  svg.append(path);
  const word = document.createElement('span');
  word.setAttribute('role', 'status');
  button.append(svg, word);
  // The games play on taps and keys anywhere: these are not for them.
  for (const type of ['pointerdown', 'pointerup', 'mousedown', 'touchstart', 'keydown', 'keyup']) button.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  button.addEventListener('click', (e) => {
    e.stopPropagation();
    if (waiting) { start(); return; }
    if (asked) return;
    show('looking', 'Looking');
    asked = setTimeout(() => looked('failed'), ANSWER_MS);
    lookNow();
  });
  show('idle', LOOK);
  if (history.state === 'updated') { history.replaceState(null, ''); show('said', 'Updated'); }
}

/** A plain visit: the card ends with a way to keep this game. It opens beside the game, so a result or a song isn't lost. */
function offerApp() {
  const over = document.getElementById('dare-over');
  if (!over) return;
  const offer = () => {
    const card = over.querySelector('.dare-card');
    if (over.hidden || !card || card.querySelector('.app-get')) return;
    card.append(Object.assign(document.createElement('a'), { className: 'app-get', href: 'get/', target: '_blank', rel: 'noopener', textContent: 'Get the app' }));
  };
  new MutationObserver(offer).observe(over, { childList: true, attributes: true, attributeFilter: ['hidden'] });
  offer();
}

if (!installed()) {
  document.addEventListener('DOMContentLoaded', offerApp);
} else {
  document.documentElement.classList.add('is-app');
  addButton();
  document.addEventListener('DOMContentLoaded', watchCard); // the games make their card in their own script, which runs after this one
  for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, played, { capture: true, passive: true });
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
  if (shell) {
    globalThis.gameAppLooked = looked; // the app answers here
    look = () => shell.look();
    lookNow();
  } else if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (e) => { if (['fresh', 'same', 'failed'].includes(e.data)) looked(e.data); });
    look = () => { navigator.serviceWorker.ready.then((r) => r.active?.postMessage('look')).catch(() => looked('failed')); };
    navigator.serviceWorker.register('sw.js').then(lookNow).catch(() => { /* the game still works online */ });
  }
  setInterval(() => { if (!document.hidden && !waiting) lookNow(); }, AWAY_MS); // left open for long
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt >= AWAY_MS) { touched = false; resting = true; place(); } // back after a while: a new version may start now
    if (waiting) looked('fresh'); else if (Date.now() - lookedAt >= AGAIN_MS) lookNow();
  });
}
