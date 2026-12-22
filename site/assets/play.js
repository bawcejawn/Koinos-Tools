// Shared by the game pages: what you played today, a countdown to the next one, small sounds, a burst of confetti
// and a Share button. Everything stays in this browser (two localStorage keys, below); nothing is fetched, signed or
// sent, and everything is shown as text (textContent), never as HTML.

export const RESULTS_KEY = 'koinos-tools.play-results.v1';
export const SOUND_KEY = 'koinos-tools.play-sound';
const DAY_MS = 86_400_000;
const KEEP_DAYS = 60;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** The five games with something new every day, in the order they are offered. None needs a wallet. */
export const DAILY = Object.freeze([
  { id: 'word-of-the-block', icon: '🔤', short: 'Word', name: 'Word of the block' },
  { id: 'spot-the-fake', icon: '🕵️', short: 'Fakes', name: 'Spot the fake' },
  { id: 'trivia-daily', icon: '❓', short: 'Trivia', name: 'Koinos trivia' },
  { id: 'koin-clicker', icon: '🪙', short: 'Clicker', name: 'Koin clicker' },
  { id: 'streak-garden', icon: '🌱', short: 'Garden', name: 'Streak garden' },
]);

/** The UTC day (YYYY-MM-DD) of a time in ms: every game changes at midnight UTC. */
export const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);

/**
 * Saved results from text: { [game]: { [day]: result } }. A result is a list of true/false (one per question) or a
 * whole number (a score). Anything else is dropped, never an error: a person's own browser storage is not trusted.
 */
export function readResults(text) {
  let raw;
  try { raw = JSON.parse(text); } catch { return {}; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  for (const [game, days] of Object.entries(raw)) {
    if (!/^[a-z-]{1,40}$/.test(game) || !days || typeof days !== 'object') continue;
    const good = Object.entries(days).filter(([d, r]) => DAY.test(d)
      && ((Number.isInteger(r) && r >= 0) || (Array.isArray(r) && r.length <= 50 && r.every((x) => typeof x === 'boolean'))));
    if (good.length) out[game] = Object.fromEntries(good.sort(([a], [b]) => (a < b ? -1 : 1)).slice(-KEEP_DAYS));
  }
  return out;
}

/** The results with one more. The first result of a day stays, unless `better` says the new one replaces it. Pure. */
export function withResult(results, game, day, result, better = () => false) {
  const old = results[game]?.[day];
  if (old !== undefined && !better(result, old)) return results;
  const days = Object.entries({ ...results[game], [day]: result }).sort(([a], [b]) => (a < b ? -1 : 1)).slice(-KEEP_DAYS);
  return { ...results, [game]: Object.fromEntries(days) };
}

/** Days in a row a game was played, up to today (or up to yesterday while today is still open). Pure. */
export function gameStreak(results, game, today) {
  const days = results[game] ?? {};
  let t = Date.parse(`${today}T00:00:00Z`);
  if (!(today in days)) t -= DAY_MS;
  let n = 0;
  for (; dayKey(t) in days; t -= DAY_MS) n += 1;
  return n;
}

/** The daily games with a done mark for today. Pure. */
export const dailyList = (results, today) => DAILY.map((g) => ({ ...g, done: results[g.id]?.[today] !== undefined }));

/** The next daily game not played yet today, after `id` and going round. Null when all are done. Pure. */
export function nextDaily(results, today, id) {
  const list = dailyList(results, today);
  const at = list.findIndex((g) => g.id === id);
  return [...list.slice(at + 1), ...list.slice(0, Math.max(at, 0))].find((g) => !g.done) ?? null;
}

/** Time until midnight UTC in plain words: "5 h 12 min", "9 min" or "less than a minute". Pure. */
export function untilTomorrow(now) {
  const min = Math.floor((DAY_MS - (now % DAY_MS)) / 60_000);
  if (min < 1) return 'less than a minute';
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

/** The score in a friend's "?beat=120" link: a whole number from 1 to max, or null. It is only what the link says. Pure. */
export function beatOf(search, max) {
  const text = new URLSearchParams(search).get('beat') ?? '';
  const n = /^\d{1,6}$/.test(text) ? Number(text) : 0;
  return n >= 1 && n <= max ? n : null;
}
/** A share text whose link on the last line dares a friend to beat `score`. A score of 0 dares nobody. Pure. */
export function withBeat(text, score) {
  if (!(score > 0)) return text;
  return text.replace(/(https:\/\/\S+)$/, (url) => `${url}${url.includes('?') ? '&' : '?'}beat=${score}`);
}
/** How it went against the friend's score, or '' without one. Pure. */
export const beatWords = (score, beat) => (beat === null ? '' : score > beat ? `You beat your friend's ${beat}! 🎉` : score === beat ? `A tie: your friend got ${beat} too.` : `Your friend still leads with ${beat}.`);

// ---------- this browser ----------

const stored = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const store = (key, text) => { try { localStorage.setItem(key, text); } catch { /* private mode: nothing kept */ } };

export const loadResults = () => readResults(stored(RESULTS_KEY));
/** Today's saved result of a game, or undefined. */
export const todaysResult = (game, now = Date.now()) => loadResults()[game]?.[dayKey(now)];
/** Saves today's result and tells the play bar. */
export function saveResult(game, result, { better, now = Date.now() } = {}) {
  store(RESULTS_KEY, JSON.stringify(withResult(loadResults(), game, dayKey(now), result, better)));
  document.dispatchEvent(new CustomEvent('play:saved'));
}

export const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- sound: short notes made here, nothing loaded. Off until the person turns it on. ----------

const NOTES = {
  tap: [[660, 0.05]],
  gold: [[880, 0.06], [1320, 0.1]],
  no: [[160, 0.12]],
  key: [[420, 0.03]],
  right: [[523, 0.09], [784, 0.14]],
  wrong: [[294, 0.12], [220, 0.18]],
  tick: [[1000, 0.03]],
  go: [[523, 0.08], [659, 0.08], [784, 0.16]],
  water: [[700, 0.05], [560, 0.05], [820, 0.05], [620, 0.08]],
  hit: [[120, 0.1], [70, 0.2]],
  win: [[523, 0.1], [659, 0.1], [784, 0.1], [1047, 0.28]],
};
let audio = null;
export const soundOn = () => stored(SOUND_KEY) === 'on';

export function sound(name) {
  if (!soundOn() || !NOTES[name]) return;
  try {
    audio ??= new AudioContext();
    if (audio.state === 'suspended') audio.resume();
    let t = audio.currentTime;
    for (const [hz, seconds] of NOTES[name]) {
      const osc = audio.createOscillator();
      const vol = audio.createGain();
      osc.type = 'triangle';
      osc.frequency.value = hz;
      vol.gain.setValueAtTime(0.12, t);
      vol.gain.exponentialRampToValueAtTime(0.001, t + seconds);
      osc.connect(vol).connect(audio.destination);
      osc.start(t);
      osc.stop(t + seconds);
      t += seconds * 0.8;
    }
  } catch { /* no sound on this device */ }
}

/** A small "Sound: off / on" button. */
export function soundButton() {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'secondary play-sound';
  const show = () => {
    b.textContent = soundOn() ? '🔊' : '🔇';
    b.setAttribute('aria-label', soundOn() ? 'Sound is on. Turn it off' : 'Sound is off. Turn it on');
    b.title = b.getAttribute('aria-label');
  };
  b.addEventListener('click', () => {
    store(SOUND_KEY, soundOn() ? 'off' : 'on');
    show();
    sound('right');
  });
  show();
  return b;
}

// ---------- confetti ----------

const COLOURS = ['#5b3cc4', '#f4b400', '#2e9b4f', '#e4572e', '#2d7ff9', '#e85d9e'];

/** A short burst of paper over the page. Nothing for people who asked their device for less motion. */
export function confetti(count = 60) {
  if (calm()) return;
  const box = document.createElement('div');
  box.className = 'play-confetti';
  box.setAttribute('aria-hidden', 'true');
  for (let i = 0; i < count; i += 1) {
    const bit = document.createElement('i');
    bit.style.left = `${Math.random() * 100}%`;
    bit.style.background = COLOURS[i % COLOURS.length];
    bit.style.animationDelay = `${Math.random() * 0.5}s`;
    bit.style.animationDuration = `${1.8 + Math.random() * 1.4}s`;
    bit.style.setProperty('--turn', `${Math.random() * 900 - 450}deg`);
    bit.style.setProperty('--drift', `${Math.random() * 160 - 80}px`);
    box.append(bit);
  }
  document.body.append(box);
  setTimeout(() => box.remove(), 4000);
}

/** Plays a one-shot CSS animation class again, even when it is already there. */
export function pop(el, cls) {
  el.classList.remove(cls);
  void el.offsetWidth; // start over
  el.classList.add(cls);
}

/** Phones: brings the game up under the site's bar, so a new round never starts below the fold. */
export function bringUp(el) {
  if (matchMedia('(max-width: 900px)').matches) el.scrollIntoView({ block: 'start', behavior: calm() ? 'auto' : 'smooth' });
}

// ---------- the end of a game ----------

/** A Share button where the device has a share sheet (phones); null elsewhere, where Copy does the job. */
export function shareButton(getText) {
  if (typeof navigator.share !== 'function') return null;
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'play-share';
  b.textContent = 'Share';
  b.addEventListener('click', () => navigator.share({ text: getText() }).catch(() => { /* closed: nothing to do */ }));
  return b;
}

/**
 * Fills a .play-after box: what is next here ("New word in 5 h 12 min"), a Share button where there is one, and the
 * next daily game not played yet. Safe to call again.
 */
export function showAfter(box, { game, next, share }) {
  const now = Date.now();
  const when = document.createElement('p');
  when.className = 'play-when';
  const at = new Date((Math.floor(now / DAY_MS) + 1) * DAY_MS).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const tick = () => { when.textContent = `⏰ ${next} in ${untilTomorrow(Date.now())} (${at} your time).`; };
  tick();
  clearInterval(Number(box.dataset.timer));
  box.dataset.timer = String(setInterval(tick, 30_000));
  const row = document.createElement('p');
  row.className = 'actions';
  const s = share && shareButton(share);
  if (s) row.append(s, ' ');
  const other = nextDaily(loadResults(), dayKey(now), game);
  if (other) {
    const a = document.createElement('a');
    a.className = 'button secondary';
    a.href = `../${other.id}/`;
    a.textContent = `Next: ${other.icon} ${other.name} →`;
    row.append(a);
  } else {
    row.append('🎉 That was all five daily games. See you tomorrow!');
  }
  box.replaceChildren(when, row);
}

/** The last seven days of a quiz or a score as small boxes: { day, label, text } from `cell(result)`. */
export function weekStrip(game, cell, now = Date.now()) {
  const days = loadResults()[game] ?? {};
  const ol = document.createElement('ol');
  ol.className = 'play-week';
  ol.setAttribute('aria-label', 'Your last 7 days');
  for (let i = 6; i >= 0; i -= 1) {
    const t = now - i * DAY_MS;
    const r = days[dayKey(t)];
    const li = document.createElement('li');
    if (r !== undefined) li.className = 'is-played';
    const name = document.createElement('small');
    name.textContent = i === 0 ? 'Today' : new Date(t).toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    const value = document.createElement('b');
    value.textContent = r === undefined ? '·' : cell(r);
    li.append(name, value);
    ol.append(li);
  }
  return ol;
}
