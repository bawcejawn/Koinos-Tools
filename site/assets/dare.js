// Shared by the games you send to a friend (Dot Domino and the ones after it): the dare link, a board that is the same
// for both of you, the full-screen frame (score, sound button, hint, result card) and the sounds. How to use it:
// docs/dare-games.md. Nothing is fetched or counted, no wallet is touched, and every word is shown as text.
//
// A dare link keeps everything after the #, which browsers never send to a server.

// ---------- the same board for both ----------

/** Numbers from 0 to 1 that depend only on `text`, so a friend's phone deals the same board. Never for prizes or keys. */
export function rng(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return () => {
    h = (h + 0x6d2b79f5) | 0;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A name for a new board: five letters and digits. */
export const newBoard = () => crypto.getRandomValues(new Uint32Array(1))[0].toString(36).padStart(5, '0').slice(-5);

/** Today's board, the same for everyone who opens a game without a dare (it changes at midnight UTC). */
export const boardOfDay = (ms = Date.now()) => `d${Math.floor(ms / 86_400_000).toString(36).padStart(4, '0').slice(-4)}`;

// ---------- the dare link ----------

const FIELD = /^[A-Za-z0-9_-]{1,600}$/;
/** Two characters that change when the rest does: a link cut off by a chat app is noticed, not played wrongly. */
const check = (text) => Math.floor(rng(`dare:${text}`)() * 1296).toString(36).padStart(2, '0');

/** The part of a link after #: up to six short fields (letters, digits, - and _), like a board and a score. */
export function dareHash(...fields) {
  const parts = fields.map(String);
  if (!parts.length || parts.length > 6 || !parts.every((f) => FIELD.test(f))) throw new Error('A dare link holds 1 to 6 fields of letters, digits, - and _.');
  const text = parts.join('.');
  return `${text}.${check(text)}`;
}

/** The fields of a dare link as text, or null when it is no dare or was cut off. A person can type anything here: check each field. */
export function readDare(hash) {
  const parts = String(hash).replace(/^#/, '').split('.');
  const sum = parts.pop();
  if (!parts.length || parts.length > 6 || !parts.every((f) => FIELD.test(f)) || check(parts.join('.')) !== sum) return null;
  return parts;
}

/** The usual dare, a board and a score to beat: { board, score }, or null. The score is only what the link says. */
export function readScoreDare(hash, max) {
  const f = readDare(hash);
  if (f?.length !== 2 || !/^[a-z0-9]{5}$/.test(f[0]) || !/^\d{1,7}$/.test(f[1]) || Number(f[1]) > max) return null;
  return { board: f[0], score: Number(f[1]) };
}

/** Where friends open this game. A phone app has no web address of its own, so its copy of the page names the public one in <html data-dare-home>. */
const home = () => {
  const named = document.documentElement.dataset.dareHome ?? '';
  return /^https:\/\/[a-z0-9.-]+\/[a-z0-9/-]*$/.test(named) ? named : `${location.origin}${location.pathname}`;
};
/** The whole link to this game, with a dare in it. */
export const dareLink = (...fields) => `${home()}#${dareHash(...fields)}`;

// ---------- this browser ----------

const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, text) => { try { localStorage.setItem(key, text); } catch { /* private mode: nothing kept */ } };
const BEST = (game) => `koinos-tools.${game}.dare-best.v1`;

/** The best score kept in this browser, or 0. */
export function best(game) {
  const text = stored(BEST(game)) ?? '';
  return /^\d{1,7}$/.test(text) ? Number(text) : 0;
}
/** Keeps a score when it is the best so far. Says whether it was. */
export function keepBest(game, score) {
  if (!(score > best(game))) return false;
  store(BEST(game), String(score));
  return true;
}
export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
/** A short shake of the phone, on phones that can. Off with the sound, and for people who ask for less motion. */
export const buzz = (ms) => { if (soundOn() && !calm()) { try { navigator.vibrate?.(ms); } catch { /* fine without */ } } };

// ---------- sound: made here, nothing loaded ----------
// On from the first tap, because the sound is half of the fun and the tap is on a game somebody opened to play. The sound
// button is always in sight and Off is remembered for all of these games. The daily games keep their own choice.

export const SOUND_KEY = 'koinos-tools.dare-sound';
let audio = null;
let out = null;
export const soundOn = () => stored(SOUND_KEY) !== 'off';

/** Lets sound start. Browsers allow it only inside a tap or key press; stage() already calls it on every one. */
export function wake() {
  if (!soundOn()) return;
  try {
    if (!audio) {
      audio = new (window.AudioContext ?? window.webkitAudioContext)();
      out = audio.createDynamicsCompressor(); // many notes at once never crackle
      out.connect(audio.destination);
    }
    if (audio.state !== 'running') audio.resume().catch(() => { /* the next tap tries again */ });
  } catch { /* no sound on this device */ }
}
/** For games that make their own sounds: { audio, out } when sound may play now, or null. Connect to `out`. */
export const sounds = () => (soundOn() && audio?.state === 'running' ? { audio, out } : null);

const SCALE = [0, 2, 4, 7, 9]; // five notes that sound good together in any order
/** One note. `step` climbs a ladder (0 is low, 24 the top), so a chain that rings one step higher each time feels like winning. */
export function note(step, { volume = 0.15, seconds = 0.22, type = 'triangle', late = 0 } = {}) {
  const s = sounds();
  if (!s) return;
  const n = Math.max(0, Math.min(24, Math.floor(step)));
  const at = s.audio.currentTime + late;
  const osc = s.audio.createOscillator();
  const vol = s.audio.createGain();
  osc.type = type;
  osc.frequency.value = 262 * 2 ** ((SCALE[n % 5] + 12 * Math.floor(n / 5)) / 12);
  vol.gain.setValueAtTime(volume, at);
  vol.gain.exponentialRampToValueAtTime(0.001, at + seconds);
  osc.connect(vol).connect(s.out);
  osc.start(at);
  osc.stop(at + seconds);
}
/** A soft thump for something big. */
export function boom(volume = 0.35) {
  const s = sounds();
  if (!s) return;
  const at = s.audio.currentTime;
  const osc = s.audio.createOscillator();
  const vol = s.audio.createGain();
  osc.frequency.setValueAtTime(150, at);
  osc.frequency.exponentialRampToValueAtTime(40, at + 0.3);
  vol.gain.setValueAtTime(volume, at);
  vol.gain.exponentialRampToValueAtTime(0.001, at + 0.35);
  osc.connect(vol).connect(s.out);
  osc.start(at);
  osc.stop(at + 0.36);
}
/** Four quick notes up: a round went well. */
export const cheer = () => [8, 10, 12, 13].forEach((s, i) => note(s, { volume: 0.13, seconds: 0.4, late: i * 0.09 }));

// ---------- a game that runs the same on every phone ----------

/** Calls tick() exactly 60 times a second however fast the screen is, and draw() once per picture. Waits while the page is hidden. */
export function loop(tick, draw) {
  let last = 0;
  let owed = 0; // milliseconds of play not run yet
  const frame = (t) => {
    owed += Math.min(100, last ? t - last : 0);
    last = t;
    for (; owed >= 1000 / 60; owed -= 1000 / 60) tick();
    draw();
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

/** Fits a board of w by h under the score line, sharp on every screen. Returns { view, at(event) }: `at` is the tapped spot on the board. */
export function fit(canvas, w, h) {
  const view = {};
  const size = () => {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    const [W, H] = [innerWidth, innerHeight];
    canvas.width = W * ratio;
    canvas.height = H * ratio;
    const k = Math.min((W - 12) / w, (H - 70) / h);
    Object.assign(view, { ratio, k, x: (W - w * k) / 2, y: 62 + (H - 68 - h * k) / 2, width: W, height: H });
  };
  addEventListener('resize', size);
  size();
  return { view, at: (e) => ({ x: (e.clientX - view.x) / view.k, y: (e.clientY - view.y) / view.k }) };
}

// ---------- the next game ----------

/** The games that are live, in order. Each game adds its own line in the pull request that builds it (tests/dare.test.js checks it). */
export const GAMES = [
  ['dot-domino', 'Dot Domino'],
  ['gem-minute', 'Gem Minute'],
  ['think-alike', 'Think Alike'],
  ['copy-my-shot', 'Copy My Shot'],
  ['add-a-beat', 'Add a Beat'],
];
/** The game after this one: [folder, name], or null when there is no other. */
export function nextGame(id, games = GAMES) {
  const at = games.findIndex((g) => g[0] === id);
  const next = games[(at + 1) % games.length];
  return next[0] === id ? null : next;
}

/** Five squares for a part from 0 to 1, for the words people send: they say how it went without opening the link. */
export const squares = (part, full = '🟨') => {
  const n = Math.max(0, Math.min(5, Math.round((Number(part) || 0) * 5)));
  return full.repeat(n) + '⬜'.repeat(5 - n);
};

// ---------- the frame around the game ----------

function el(tag, props = {}, ...kids) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...kids);
  return e;
}
const speaker = (on) => {
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(NS, 'path');
  path.setAttribute('d', `M4 9v6h4l5 4V5L8 9z${on ? 'M17 9q2 3 0 6M20 6q4 6 0 12' : 'M17 9l5 6M22 9l-5 6'}`);
  svg.append(path);
  return svg;
};

/** Sends the words: the phone's own share sheet, or a copy, or the words in a box to copy by hand. Says what happened. */
async function send(text, box, status, sent = 'Sent? Now wait for their score.') {
  if (typeof navigator.share === 'function' && matchMedia('(pointer: coarse)').matches) {
    try { await navigator.share({ text }); status.textContent = sent; return; } catch (e) { if (e?.name === 'AbortError') return; }
  }
  try {
    await navigator.clipboard.writeText(text);
    status.textContent = 'Copied. Paste it to a friend.';
  } catch {
    box.value = text;
    box.hidden = false;
    box.focus();
    box.select();
    status.textContent = 'Copy this and send it to a friend.';
  }
}

/**
 * Puts the frame on the page and returns its parts:
 *   score(text)       the line at the top
 *   say(title, text)  big words over the board (taps go through them); hush() takes them away
 *   result(card)      the card at the end; close() takes it away. card = {
 *     title, score?, under?,                  big words, the big number (or a few words), a line under it
 *     rows?: [{ label, text, part? }],        small lines; with `part` (0 to 1) a line is also a bar
 *     picture?: Element,                      something of the game's own
 *     dare: { label?, text, link, sent? },    the words to send, the link after them (on its own line when they end in one); sent = the line once it is shared
 *     buttons: [{ label, press, main? }] }    `main` makes it the filled button instead of the dare
 */
export function stage() {
  const top = el('p', { id: 'dare-score', className: 'dare-score' });
  const title = el('h1', { id: 'dare-title' });
  const text = el('p', { id: 'dare-text' });
  const hint = el('div', { id: 'dare-hint', className: 'dare-hint', hidden: true }, title, text);
  const mute = el('button', { id: 'dare-mute', className: 'dare-mute', type: 'button' });
  const showMute = () => {
    mute.setAttribute('aria-label', soundOn() ? 'Sound is on. Turn it off' : 'Sound is off. Turn it on');
    mute.replaceChildren(speaker(soundOn()));
  };
  mute.addEventListener('click', () => {
    const on = !soundOn();
    store(SOUND_KEY, on ? 'on' : 'off');
    if (on) wake(); else audio?.suspend().catch(() => { /* already quiet */ });
    showMute();
  });
  showMute();
  const over = el('div', { id: 'dare-over', className: 'dare-over', hidden: true });
  document.body.append(top, hint, mute, over);
  for (const type of ['pointerdown', 'pointerup', 'keydown']) addEventListener(type, wake, { passive: true });

  const button = (label, press, main) => {
    const b = el('button', { type: 'button', className: main ? 'dare-button is-main' : 'dare-button', textContent: label });
    b.addEventListener('click', press);
    return b;
  };
  return {
    score: (words) => { if (top.textContent !== words) top.textContent = words; },
    say: (a, b = '') => { title.textContent = a; text.textContent = b; hint.hidden = false; },
    hush: () => { hint.hidden = true; },
    close: () => { over.hidden = true; over.replaceChildren(); },
    result(card) {
      hint.hidden = true;
      const status = el('p', { id: 'dare-status', className: 'dare-status' });
      status.setAttribute('role', 'status');
      const box = el('textarea', { id: 'dare-words', className: 'dare-words', readOnly: true, hidden: true });
      box.setAttribute('aria-label', 'Message to send');
      const others = card.buttons ?? [];
      const dare = button(card.dare.label ?? 'Dare a friend', () => send(`${card.dare.text}${card.dare.text.endsWith('\n') ? '' : ' '}${card.dare.link}`, box, status, card.dare.sent), !others.some((b) => b.main));
      dare.id = 'dare-send';
      const presses = others.map((b) => button(b.label, b.press, b.main));
      const rows = (card.rows ?? []).map((r) => {
        const fill = el('i');
        fill.style.width = `${Math.max(0, Math.min(1, r.part ?? 0)) * 100}%`;
        return el('li', {}, fill, el('span', { textContent: r.label }), el('b', { textContent: r.text }));
      });
      const list = others.findIndex((b) => b.main);
      const order = list < 0 ? [dare, ...presses] : [presses[list], dare, ...presses.filter((_, i) => i !== list)];
      const inside = el('div', { className: 'dare-card' }, el('h2', { id: 'dare-result', textContent: card.title }));
      if (card.score !== undefined) inside.append(el('p', { id: 'dare-number', className: /^[\d.,%]+$/.test(card.score) ? 'dare-number' : 'dare-number is-words', textContent: String(card.score) }));
      if (card.under) inside.append(el('p', { className: 'dare-under', textContent: card.under }));
      if (card.picture) inside.append(card.picture);
      if (rows.length) inside.append(el('ul', { className: 'dare-rows' }, ...rows));
      inside.append(...order, box, status);
      const here = new URL(home());
      const next = nextGame(here.pathname.split('/').at(-3));
      if (next) inside.append(el('a', { className: 'dare-more', href: new URL(`../../${next[0]}/play/`, here).href, textContent: `Next game: ${next[1]}` }));
      inside.setAttribute('role', 'dialog');
      inside.setAttribute('aria-labelledby', 'dare-result');
      over.replaceChildren(inside);
      over.hidden = false;
      order[0].focus({ preventScroll: true });
    },
  };
}

/** The usual words on the card for a score against a friend's (dare may be null). */
export function verdict(score, dare, isBest) {
  if (dare) return score > dare.score ? `You beat ${dare.score}!` : score === dare.score ? `A tie at ${score}!` : `${dare.score - score + 1} more to win`;
  return isBest ? 'Your best yet!' : 'Your score';
}
