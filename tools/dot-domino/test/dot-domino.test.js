import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boardOfDay, rng } from '../../../site/assets/dare.js';
import { FIRES, H, LONGEST, MOST, ROUNDS, STARS_AT, W, cheerOf, makeRound, packTaps, readTaps, replay, starsOf, step, tap } from '../src/dot-domino.js';

function play(board, index, wait, x, y) {
  const round = makeRound(rng(`${board}:${index}`), index);
  for (let i = 0; i < wait; i += 1) step(round);
  tap(round, x, y);
  for (let i = 0; !round.done && i < 5000; i += 1) step(round);
  return round;
}

test('the same board, moment and tap give the same round; another board does not', () => {
  for (let i = 0; i < 3; i += 1) assert.deepEqual(play('k3x9a', i, 77, 120, 300), play('k3x9a', i, 77, 120, 300));
  assert.notDeepEqual(makeRound(rng('aaaaa:0'), 0).dots, makeRound(rng('aaaab:0'), 0).dots);
});

test('scores of known games never change, so dares already sent stay fair', () => {
  assert.deepEqual([0, 1, 2].map((i) => play('k3x9a', i, 60, 180, 300).popped), [18, 21, 65]);
});

test('every round ends, counts its popped dots, and keeps the dots on the board', () => {
  for (let k = 0; k < 120; k += 1) {
    for (let i = 0; i < 3; i += 1) {
      const r = play(`z${k}`, i, k, (k * 37) % W, (k * 91) % H);
      assert.ok(r.done && r.tick < 2000);
      assert.equal(r.dots.length, ROUNDS[i]);
      assert.equal(r.popped, r.dots.filter((d) => d.popped).length);
      for (const d of r.dots) assert.ok(d.x >= 0 && d.x <= W && d.y >= 0 && d.y <= H);
    }
  }
  assert.equal(MOST, 165);
});

test('only the first tap counts, a tap outside lands on the edge, a broken one does nothing', () => {
  const r = makeRound(rng('k3x9a:0'), 0);
  assert.equal(tap(r, NaN, 5), false);
  assert.equal(tap(r, -50, 9999), true);
  assert.deepEqual([r.pops[0].x, r.pops[0].y], [0, H]);
  assert.equal(tap(r, 10, 10), false);
  assert.equal(r.pops.length, 1);
});

test('it feels generous: a careless tap still pops plenty, and the last round is the biggest', () => {
  const middle = [0, 1, 2].map((i) => {
    const all = Array.from({ length: 120 }, (_, k) => play(`g${k}`, i, 60, 60 + ((k * 53) % 240), 60 + ((k * 97) % 480)).popped / ROUNDS[i]).sort((a, b) => a - b);
    return all[60];
  });
  assert.ok(middle[0] > 0.35 && middle[2] > 0.8 && middle[2] > middle[0], middle.join(' '));
});

test('boardOfDay: one a day, and it fits in a link', () => {
  const day = Date.parse('2026-12-31T00:00:00Z');
  assert.match(boardOfDay(day), /^d[a-z0-9]{4}$/);
  assert.equal(boardOfDay(day), boardOfDay(day + 86_399_999));
  assert.notEqual(boardOfDay(day), boardOfDay(day + 86_400_000));
});

test('a firework dot throws six sparks that land and pop dots further away', () => {
  const r = makeRound(rng('k3x9a:0'), 0);
  assert.equal(r.dots.filter((d) => d.fire).length, FIRES[0]);
  const fire = r.dots.find((d) => d.fire);
  tap(r, fire.x, fire.y);
  let most = 0;
  let landed = 0;
  while (!r.done) {
    const before = r.sparks.length;
    step(r);
    most = Math.max(most, r.sparks.length);
    landed += r.pops.filter((p) => p.spark && p.born === r.tick).length;
    assert.ok(r.sparks.length <= before + 6 * FIRES[0]);
  }
  assert.ok(most >= 6);
  assert.equal(landed, 6 * r.dots.filter((d) => d.fire && d.popped).length);
  assert.equal(r.sparks.length, 0);
});

test('a link holds the taps, and playing them again gives exactly the score that was played', () => {
  const nextOf = (board) => (i) => rng(`${board}:${i}`);
  for (let k = 0; k < 40; k += 1) {
    const taps = [];
    let score = 0;
    for (let i = 0; i < 3; i += 1) {
      const r = play(`w${k}`, i, k * 7, (k * 37.77) % W, (k * 91.31) % H);
      taps.push(r.taken);
      score += r.popped;
    }
    const again = readTaps(packTaps(taps));
    assert.deepEqual(again, taps);
    const game = replay(again, nextOf(`w${k}`));
    assert.equal(game.score, score);
    assert.deepEqual(game.rounds.map((r) => r.curve.at(-1)), game.rounds.map((r) => r.popped));
  }
});

test('taps that are off the board, too late, cut or not text are no dare; waiting for ever still fits in a link', () => {
  const good = '05k50ac'.repeat(3);
  assert.equal(readTaps(good).length, 3);
  for (const bad of [null, 5, '', good.slice(1), `${good}0`, good.toUpperCase(), 'zzz50ac'.repeat(3), '05kzzac'.repeat(3), '05k50zz'.repeat(3), good.replace('0', '.')]) assert.equal(readTaps(bad), null, String(bad));
  const r = makeRound(rng('k3x9a:0'), 0);
  for (let i = 0; i < LONGEST + 500; i += 1) step(r);
  assert.equal(r.tick, LONGEST);
  tap(r, W, H);
  assert.equal(packTaps([r.taken]).length, 7);
});

test('stars: how many, and what the next one takes', () => {
  assert.deepEqual([0, STARS_AT[0], STARS_AT[1] - 1, STARS_AT[2], MOST].map(starsOf), [{ stars: 0, more: STARS_AT[0] }, { stars: 1, more: STARS_AT[1] - STARS_AT[0] }, { stars: 1, more: 1 }, { stars: 3, more: 0 }, { stars: 3, more: 0 }]);
});

test('words for a round', () => {
  assert.deepEqual([45, 40, 30, 15, 3].map((n) => cheerOf(n, 45)), ['Every one!', 'Huge!', 'Great chain!', 'Nice!', 'Small one!']);
});

test('rules: only safe math (no sin, pow, clock or random)', () => {
  const code = readFileSync(new URL('../src/dot-domino.js', import.meta.url), 'utf8').replace(/\/\/.*$|\/\*[^]*?\*\//gm, '');
  assert.doesNotMatch(code, /Math\.(random|sin|cos|tan|pow|exp|log|hypot|atan2?)|\*\*|Date\.now|performance/);
});
