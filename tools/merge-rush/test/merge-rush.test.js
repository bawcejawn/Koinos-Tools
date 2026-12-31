import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rng } from '../../../site/assets/dare.js';
import * as E from '../src/merge-rush.js';

/** Plays a whole game with a drop every `gap` ticks at the place `where(game)` gives. */
function play(board, gap, where) {
  const g = E.newGame(board, rng);
  const seen = [];
  while (!g.done) {
    if (g.tick % gap === 0 && E.canDrop(g)) E.drop(g, where(g));
    seen.push(...E.step(g));
  }
  return { g, seen };
}
const anywhere = (name) => { const next = rng(name); return () => next() * E.W; };
/** An empty tray with only these gems in it. */
function tray(...gems) {
  const g = E.newGame('k3x9a', rng);
  g.gems = [];
  for (const [kind, x, y] of gems) {
    g.hand = kind; g.ready = 0;
    E.drop(g, x);
    Object.assign(g.gems.at(-1), { y, py: y, vy: 0 });
  }
  return g;
}
const run = (g, ticks) => { const all = []; for (let i = 0; i < ticks; i += 1) all.push(...E.step(g)); return all; };

test('the same board and drops give the same game; another board gives other gems', () => {
  const a = play('k3x9a', 40, anywhere('a')).g;
  const again = E.replay('k3x9a', a.drops, rng);
  assert.equal(again.score, a.score);
  assert.deepEqual(again.gems, a.gems);
  assert.equal(E.replay('k3x9a', [[0, 100], [1, 100]], rng), null, 'a drop too soon is no real game');
  assert.equal(E.replay('k3x9a', [[E.LENGTH + 5, 100]], rng), null, 'nor one after the end');
  const gems = (board) => { const g = E.newGame(board, rng); return Array.from({ length: 40 }, () => { g.ready = 0; const k = g.hand; E.drop(g, 100); return k; }); };
  assert.deepEqual(gems('aaaaa'), gems('aaaaa'));
  assert.notDeepEqual(gems('aaaaa'), gems('aaaab'));
});

test('the score of a known game never changes, so dares already sent stay fair', () => {
  const drops = Array.from({ length: 80 }, (_, i) => [i * 45, 20 + (i * 97) % 320]);
  const g = E.replay('k3x9a', drops, rng);
  assert.deepEqual([g.score, g.joins, g.bestChain, g.biggest], [9480,74,5,7]);
});

test('only math that every browser does the same way', () => {
  const code = readFileSync(new URL('../src/merge-rush.js', import.meta.url), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
  const used = new Set([...code.matchAll(/Math\.(\w+)/g)].map((m) => m[1]));
  for (const f of used) assert.ok(['sqrt', 'min', 'max', 'floor', 'round'].includes(f), f);
  assert.doesNotMatch(code, /\*\*|Date|performance/);
});

test('two that match join into the next size; two that differ do not', () => {
  const same = tray([1, 100, 560], [1, 145, 560]);
  const [joined] = run(same, 60);
  assert.equal(joined.type, 'join');
  assert.deepEqual(same.gems.map((o) => o.kind), [2]);
  assert.equal(same.score, E.GEMS[2].points);
  const differ = tray([1, 100, 560], [2, 145, 560]);
  assert.deepEqual(run(differ, 60), []);
  assert.equal(differ.gems.length, 2);
});

test('a star joins with anything but another star; two of the biggest burst', () => {
  const star = tray([4, 100, 530], [E.STAR, 160, 530]);
  run(star, 60);
  assert.deepEqual(star.gems.map((o) => o.kind), [5]);
  const stars = tray([E.STAR, 100, 560], [E.STAR, 130, 560]);
  run(stars, 60);
  assert.equal(stars.gems.length, 2);
  const top = tray([7, 98, 490], [7, 262, 490]);
  assert.equal(run(top, 60)[0].type, 'burst');
  assert.equal(top.gems.length, 0);
  assert.equal(top.score, 1000);
});

test('a join that sets off the next is a chain and pays more; slow joins are not', () => {
  const g = tray([0, 100, 570], [0, 134, 570], [1, 80, 520]);
  const joins = run(g, 90).filter((e) => e.type === 'join');
  assert.deepEqual(joins.map((e) => e.chain), [1, 2]);
  assert.equal(joins[1].points, E.GEMS[2].points * 2);
  assert.equal(g.bestChain, 2);
  const slow = tray([0, 100, 570], [0, 134, 570]);
  run(slow, E.CHAIN + 60);
  slow.hand = 1; E.drop(slow, slow.gems[0].x);
  assert.deepEqual(run(slow, 90).filter((e) => e.type === 'join').map((e) => e.chain), [1]);
});

test('the last ten seconds count double, and the gems left pay once more', () => {
  const g = tray([1, 100, 560], [1, 145, 560]);
  g.tick = E.LENGTH - E.RUSH + 1;
  for (const o of g.gems) o.born = g.tick;
  assert.equal(run(g, 60)[0].points, E.GEMS[2].points * 2);
  run(g, E.LENGTH);
  assert.ok(g.done);
  assert.equal(g.bonus, E.GEMS[2].points);
  assert.equal(g.score, E.GEMS[2].points * 3);
  assert.equal(E.drop(g, 100), false);
  assert.deepEqual(E.step(g), []);
});

test('dropping in one place overfills the tray: it spills, costs points and the game goes on', () => {
  const { g, seen } = play('k3x9a', 30, () => 180);
  const spills = seen.filter((e) => e.type === 'spill');
  assert.ok(spills.length >= 1);
  assert.ok(spills.every((e) => e.gems.length && e.cost >= 0 && e.cost <= E.SPILL_COST));
  assert.ok(g.done && g.score >= 0);
});

test('any drops at all: the game ends on time, gems stay in the tray, the score fits a link', () => {
  for (let k = 0; k < 40; k += 1) {
    const { g, seen } = play(`z${k}`, 28 + k, anywhere(`w${k}`));
    assert.equal(g.tick, E.LENGTH);
    assert.ok(seen.filter((e) => e.type === 'join').length > 5, 'something good keeps happening');
    for (const o of g.gems) assert.ok(o.x >= o.r - 0.5 && o.x <= E.W - o.r + 0.5 && o.y <= E.H - o.r + 0.5 && Number.isFinite(o.y));
    assert.ok(Number.isInteger(g.score) && g.score % 5 === 0 && g.score > 0 && g.score < E.MOST / 5);
  }
});

test('a place outside the tray lands inside it; nonsense is no drop', () => {
  const g = E.newGame('k3x9a', rng);
  assert.equal(E.drop(g, NaN), false);
  assert.equal(E.drop(g, -500), true);
  assert.equal(g.drops[0][1], E.radius(g.gems.at(-1).kind));
  assert.equal(E.drop(g, 100), false, 'the next gem is not ready yet');
});

test("today's gems change at midnight UTC and make a valid board name", () => {
  const noon = Date.parse('2026-12-31T12:00:00Z');
  assert.equal(E.boardOfDay(noon), E.boardOfDay(noon + 11 * 3_600_000));
  assert.notEqual(E.boardOfDay(noon), E.boardOfDay(noon + 12 * 3_600_000));
  assert.match(E.boardOfDay(noon), /^[a-z0-9]{5}$/);
});
