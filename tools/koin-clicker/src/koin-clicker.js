// Koin clicker daily (item 121): tap the coin for 30 seconds. Runs in Node.js 22+ and the browser.
//
// The game teaches Mana without a word of theory: every tap uses 1 Mana, the Mana bar refills at a steady rate,
// and a tap on an empty bar does nothing, just like a send with no Mana left. Tapping steadily beats mashing.
// Now and then the coin turns gold for a moment and a tap is worth 5.
//
// Pure functions of time (milliseconds), so tests and the page drive the same rules. Nothing is read from a node,
// nothing is signed. Saving a best score on chain waits for the game kit (item 112).

import { seeded, daySeed } from '../../spot-the-fake/src/spot-the-fake.js';

export { daySeed };
export const GAME_MS = 30_000;
export const MANA_MAX = 20;
export const MANA_PER_SECOND = 5; // a full bar in 4 seconds
export const GOLD_POINTS = 5;
export const GOLD_MS = 1_500;
export const GOLD_TIMES = 4;

/** The moments (ms after start) when the coin is gold: the same for everyone with the same seed. */
export function goldWindows(seed) {
  if (!Number.isInteger(seed) || seed < 0) throw new TypeError('seed must be a whole number of at least 0');
  const random = seeded(seed);
  // One gold moment in each quarter of the game, never in the first or last second.
  const part = (GAME_MS - 2_000) / GOLD_TIMES;
  return Array.from({ length: GOLD_TIMES }, (_, i) => {
    const start = Math.round(1_000 + i * part + random() * (part - GOLD_MS));
    return { start, end: start + GOLD_MS };
  });
}

/** A new game, started at `now` (ms). */
export function newGame({ seed, now }) {
  if (!Number.isFinite(now)) throw new TypeError('now must be a time in ms');
  return { seed, startedAt: now, score: 0, taps: 0, golds: 0, empty: 0, mana: MANA_MAX, manaAt: now, gold: goldWindows(seed) };
}

const clampNow = (game, now) => Math.min(Math.max(now, game.startedAt), game.startedAt + GAME_MS);

/** The Mana at `now`: what was left, plus the steady refill, up to the top of the bar. */
export function manaAt(game, now) {
  const t = clampNow(game, now);
  return Math.min(MANA_MAX, game.mana + ((t - game.manaAt) / 1000) * MANA_PER_SECOND);
}

/** What the page shows at `now`. */
export function view(game, now) {
  const elapsed = now - game.startedAt;
  const left = Math.max(0, GAME_MS - elapsed);
  return {
    left,
    over: left === 0,
    mana: manaAt(game, now),
    gold: game.gold.some((w) => elapsed >= w.start && elapsed < w.end),
    score: game.score,
  };
}

/**
 * One tap at `now`. Returns { game, got, why }: got is the points it scored (0 when the bar was empty or the game
 * is over), why is 'over', 'no-mana', 'gold' or 'coin'. The game object is not changed; a new one is returned.
 */
export function tap(game, now) {
  const v = view(game, now);
  if (now < game.startedAt || v.over) return { game, got: 0, why: 'over' };
  if (v.mana < 1) return { game: { ...game, empty: game.empty + 1 }, got: 0, why: 'no-mana' };
  const got = v.gold ? GOLD_POINTS : 1;
  return {
    game: { ...game, score: game.score + got, taps: game.taps + 1, golds: game.golds + (v.gold ? 1 : 0), empty: game.empty, mana: v.mana - 1, manaAt: now },
    got,
    why: v.gold ? 'gold' : 'coin',
  };
}

// Marks to aim for. A calm 4 taps a second with the gold taps gets silver; gold needs Mana saved for the gold coin.
export const MEDALS = Object.freeze([
  { from: 340, icon: '💎', name: 'Diamond' },
  { from: 280, icon: '🥇', name: 'Gold' },
  { from: 200, icon: '🥈', name: 'Silver' },
  { from: 100, icon: '🥉', name: 'Bronze' },
]);

/** The medal a score earns (null below bronze) and the next one up (null at the top): { medal, next, toNext }. */
export function medalFor(score) {
  const i = MEDALS.findIndex((m) => score >= m.from);
  const next = i === -1 ? MEDALS.at(-1) : MEDALS[i - 1] ?? null;
  return { medal: MEDALS[i] ?? null, next, toNext: next ? next.from - score : 0 };
}

const dateOf = (seed) => {
  const s = String(seed);
  return /^20\d{6}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6)}` : null;
};

/** The end screen: the score, a plain lesson about Mana, and a share text. */
export function result(game, { best = 0 } = {}) {
  const { score, taps, golds, empty } = game;
  const lesson = empty > taps / 4
    ? `${empty} taps hit an empty Mana bar and did nothing. On Koinos too: no Mana, no send. Tap steadily and let it refill.`
    : empty > 0
      ? `${empty} taps found the bar empty. Mana comes back at a steady rate, so a steady rhythm wins.`
      : 'You never ran out of Mana. That is how to send on Koinos too: keep some in reserve.';
  const day = dateOf(game.seed);
  const { medal } = medalFor(score);
  const title = day ? `Koin clicker (${day})` : `Koin clicker (set ${game.seed})`;
  return {
    score,
    newBest: score > best,
    lesson,
    share: `${title}: ${score} points, ${golds} gold taps ${medal?.icon ?? '🪙'}\nhttps://koinos-tools.pages.dev/koin-clicker/`,
  };
}

// Today's best on this device: one small record, no address, no key.
export const BEST_KEY = 'koinos-tools.koin-clicker.best.v1';

/** Reads a saved best: { day, best } for today, else 0. Anything odd counts as no record. */
export function readBest(text, day) {
  try {
    const r = JSON.parse(text ?? 'null');
    if (r && r.day === day && Number.isInteger(r.best) && r.best >= 0 && r.best <= 10_000) return r.best;
  } catch { /* a broken record is no record */ }
  return 0;
}
