// Koin clicker daily: the rules, as functions of time.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { newGame, tap, view, manaAt, goldWindows, result, readBest, GAME_MS, MANA_MAX, MANA_PER_SECOND, GOLD_POINTS, GOLD_TIMES, MEDALS, medalFor } from '../src/koin-clicker.js';

const T0 = 1_000_000;
const outsideGold = (g) => {
  for (let t = 0; t < GAME_MS; t += 50) if (!g.gold.some((w) => t >= w.start && t < w.end)) return T0 + t;
  throw new Error('no plain moment');
};

test('a tap scores 1 and uses 1 Mana; the bar starts full', () => {
  const g = newGame({ seed: 1, now: T0 });
  assert.equal(view(g, T0).mana, MANA_MAX);
  const t = outsideGold(g);
  const r = tap(g, t);
  assert.equal(r.got, 1);
  assert.equal(r.why, 'coin');
  assert.equal(r.game.score, 1);
  assert.equal(view(r.game, t).mana, MANA_MAX - 1);
  assert.equal(g.score, 0, 'the old game is not changed');
});

test('an empty bar scores nothing, then Mana refills at a steady rate up to the top', () => {
  let g = newGame({ seed: 3, now: T0 });
  // gold off: use a seed's plain moment and tap 20 times at the same instant
  const t = T0 + 200;
  for (let i = 0; i < MANA_MAX; i += 1) g = tap(g, t).game;
  assert.ok(view(g, t).mana < 1);
  const r = tap(g, t);
  assert.equal(r.got, 0);
  assert.equal(r.why, 'no-mana');
  assert.equal(r.game.empty, 1);
  assert.equal(manaAt(g, t + 1000), MANA_PER_SECOND);
  assert.equal(manaAt(g, t + 60_000), MANA_MAX, 'never above the top');
});

test('gold moments: 4 per game, inside the game, 5 points a tap, the same for the same seed', () => {
  const w = goldWindows(20261208);
  assert.equal(w.length, GOLD_TIMES);
  assert.deepEqual(w, goldWindows(20261208));
  assert.notDeepEqual(w, goldWindows(20261209));
  for (const x of w) assert.ok(x.start >= 1000 && x.end <= GAME_MS - 1000, JSON.stringify(x));
  const g = newGame({ seed: 20261208, now: T0 });
  const r = tap(g, T0 + w[0].start + 10);
  assert.equal(r.got, GOLD_POINTS);
  assert.equal(r.why, 'gold');
  assert.equal(r.game.golds, 1);
  assert.throws(() => goldWindows(-1), /seed/);
});

test('no taps before the start or after 30 seconds', () => {
  const g = newGame({ seed: 1, now: T0 });
  assert.equal(tap(g, T0 - 1).why, 'over');
  assert.equal(tap(g, T0 + GAME_MS).why, 'over');
  assert.equal(view(g, T0 + GAME_MS + 5).over, true);
  assert.equal(view(g, T0 + GAME_MS + 5).left, 0);
  assert.throws(() => newGame({ seed: 1, now: NaN }), /now/);
});

test('steady tapping beats mashing', () => {
  const play = (gap) => {
    let g = newGame({ seed: 9, now: T0 });
    for (let t = T0; t < T0 + GAME_MS; t += gap) g = tap(g, t).game;
    return g;
  };
  const mash = play(20); // 50 taps a second
  const steady = play(200); // 5 a second = the refill
  assert.ok(steady.empty === 0);
  assert.ok(mash.empty > 0);
  // mashing can't beat the Mana limit: at most the full bar plus 30 s of refill, as taps
  assert.ok(mash.taps <= MANA_MAX + (GAME_MS / 1000) * MANA_PER_SECOND + 1);
});

test('result: lesson, new best, share text', () => {
  const r = result({ seed: 20261208, score: 180, taps: 150, golds: 8, empty: 0 }, { best: 100 });
  assert.equal(r.newBest, true);
  assert.match(r.lesson, /never ran out/);
  assert.equal(r.share, 'Koin clicker (2026-12-08): 180 points, 8 gold taps 🥉\nhttps://koinos-tools.pages.dev/koin-clicker/');
  assert.match(result({ seed: 5, score: 10, taps: 10, golds: 0, empty: 30 }).lesson, /no Mana, no send/);
  assert.match(result({ seed: 5, score: 10, taps: 10, golds: 0, empty: 1 }).lesson, /steady rhythm/);
  assert.equal(result({ seed: 5, score: 10, taps: 10, golds: 0, empty: 0 }, { best: 10 }).newBest, false);
});

test('readBest: only today\'s record counts; anything odd is no record', () => {
  assert.equal(readBest('{"day":20261208,"best":42}', 20261208), 42);
  assert.equal(readBest('{"day":20261207,"best":42}', 20261208), 0);
  for (const bad of [null, '', 'nope', '{"day":20261208,"best":-1}', '{"day":20261208,"best":"9"}', '{"day":20261208,"best":1e9}']) {
    assert.equal(readBest(bad, 20261208), 0, String(bad));
  }
});

test('medals: one for each mark, what is next, nothing below bronze and nothing above diamond', () => {
  assert.deepEqual([99, 100, 200, 280, 340, 900].map((n) => medalFor(n).medal?.name ?? null), [null, 'Bronze', 'Silver', 'Gold', 'Diamond', 'Diamond']);
  assert.deepEqual([medalFor(0).toNext, medalFor(150).toNext, medalFor(279).toNext], [100, 50, 1]);
  assert.equal(medalFor(340).next, null);
  // the top medal can be reached: every gold moment tapped 10 times a second with Mana saved for it, the rest between
  let game = newGame({ seed: 20261208, now: 0 });
  for (let t = 0; t < 30_000; t += 100) {
    const v = view(game, t);
    const soon = game.gold.some((w) => w.start > t && w.start - t < 3_000);
    if (v.gold || (!soon && v.mana > 15)) game = tap(game, t).game;
  }
  assert.ok(game.score >= MEDALS[0].from, `a perfect game scores ${game.score}`);
});
