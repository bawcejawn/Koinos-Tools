import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rng } from '../../../site/assets/dare.js';
import { H, MOST, ROUNDS, W, boardOfDay, cheerOf, makeRound, step, tap } from '../src/chain-pop.js';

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
  assert.deepEqual([0, 1, 2].map((i) => play('k3x9a', i, 60, 180, 300).popped), [18, 37, 61]);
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

test('the board of the day: one a day, a good board name for a link', () => {
  const day = Date.parse('2026-12-31T00:00:00Z');
  assert.match(boardOfDay(day), /^d[a-z0-9]{4}$/);
  assert.equal(boardOfDay(day), boardOfDay(day + 86_399_999));
  assert.notEqual(boardOfDay(day), boardOfDay(day + 86_400_000));
});

test('words for a round', () => {
  assert.deepEqual([45, 40, 30, 15, 3].map((n) => cheerOf(n, 45)), ['Every one!', 'Huge!', 'Great chain!', 'Nice!', 'Small one!']);
});

test('the rules use only math that every browser does the same way', () => {
  const code = readFileSync(new URL('../src/chain-pop.js', import.meta.url), 'utf8').replace(/\/\/.*$|\/\*[^]*?\*\//gm, '');
  assert.doesNotMatch(code, /Math\.(random|sin|cos|tan|pow|exp|log|hypot|atan2?)|\*\*|Date\.now|performance/);
});
