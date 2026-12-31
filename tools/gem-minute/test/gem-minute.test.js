import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rng } from '../../../site/assets/dare.js';
import * as E from '../src/gem-minute.js';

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
  let i = 0;
  const { g } = play('k3x9a', 45, () => 20 + (i++ * 97) % 320);
  assert.equal(E.replay('k3x9a', g.drops, rng).score, g.score);
  assert.deepEqual([g.score, g.joins, g.bestChain, g.biggest, g.pulls], [11295, 78, 3, 7, 3]);
});

test('only math that every browser does the same way', () => {
  const code = readFileSync(new URL('../src/gem-minute.js', import.meta.url), 'utf8').replace(/\/\/.*$|\/\*[\s\S]*?\*\//gm, '');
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

test('an overfull tray spills, costs points and the game goes on', () => {
  // Dropping anywhere as fast as it goes overfills the tray in most games.
  const games = Array.from({ length: 12 }, (_, k) => play(`s${k}`, E.WAIT, anywhere(`t${k}`)));
  const { g, seen } = games.find((x) => x.g.spills);
  const spills = seen.filter((e) => e.type === 'spill');
  assert.ok(spills.length >= 1);
  assert.ok(spills.every((e) => e.gems.length && e.cost >= 0 && e.cost <= E.SPILL_COST));
  assert.equal(g.spills, spills.length);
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

test('the rush meter: chains fill it faster, a full one turns the magnet on, a spill empties it', () => {
  const one = tray([0, 100, 570], [0, 134, 570]);
  run(one, 60);
  assert.equal(one.meter, 1);
  const two = tray([0, 100, 570], [0, 134, 570], [1, 80, 520]);
  run(two, 90);
  assert.equal(two.meter, 1 + 3);
  two.meter = two.need;
  assert.equal(E.step(two)[0].type, 'magnet');
  assert.ok(E.pulling(two));
  assert.deepEqual([two.meter, two.pulls], [0, 1]);
  assert.ok(two.need > E.METER, 'the next one takes more');
  run(two, E.PULL);
  assert.equal(E.pulling(two), false);
  let spilled = 0;
  for (let k = 0; k < 12; k += 1) {
    const g = E.newGame(`s${k}`, rng), next = anywhere(`t${k}`);
    while (!g.done) {
      if (E.canDrop(g)) E.drop(g, next());
      if (E.step(g).some((e) => e.type === 'spill')) { spilled += 1; assert.equal(g.meter, 0); }
    }
  }
  assert.ok(spilled > 0);
});

test('the magnet joins small gems from across the tray, leaves big ones, and never spills', () => {
  const far = () => tray([1, 30, 560], [1, 330, 560]);
  const off = far();
  assert.deepEqual(run(off, E.PULL), []);
  const on = far();
  on.meter = on.need;
  const seen = run(on, E.PULL);
  assert.deepEqual(seen.map((e) => e.type), ['magnet', 'join']);
  assert.equal(on.meter, 0, 'its own joins do not fill the meter');
  const big = tray([5, 70, 520], [5, 290, 520]);
  big.meter = big.need;
  assert.deepEqual(run(big, E.PULL).map((e) => e.type), ['magnet']);
  for (let k = 0; k < 8; k += 1) {
    const g = E.newGame(`m${k}`, rng), next = rng(`n${k}`);
    while (!g.done) {
      E.drop(g, next() * E.W);
      const pulled = E.pulling(g), list = E.step(g);
      if (E.pulling(g)) {
        assert.ok(!list.some((e) => e.type === 'spill'));
        assert.ok(g.gems.every((o) => o.high === 0));
        if (pulled) assert.ok(list.every((e) => !e.chain || e.chain <= 2));
      }
    }
    assert.ok(g.pulls >= 1 && g.pulls <= 8, `${g.pulls} magnets`);
  }
});

test('the pace: noted every five seconds, fits a link, and comes back the same', () => {
  const { g } = play('k3x9a', 40, anywhere('a'));
  assert.equal(g.pace.length, 12);
  assert.equal(g.pace.at(-1) + g.bonus, g.score);
  const text = E.paceText(g);
  assert.match(text, /^[0-9a-z]{36}$/);
  const pace = E.readPace(text);
  assert.deepEqual(pace, g.pace);
  assert.equal(E.friendAt(pace, 0), 0);
  pace.forEach((n, i) => assert.equal(E.friendAt(pace, (i + 1) * 300), n));
  assert.equal(E.friendAt([100, 200, ...Array(10).fill(200)], 450), 150, 'halfway between two notes');
  for (const bad of [undefined, '', text.slice(1), `${text}0`, text.toUpperCase().replace(/^./, 'A'), `${text.slice(1)}-`]) assert.equal(E.readPace(bad), null);
});

test('every score has a name, and all but the last a next one', () => {
  assert.deepEqual(E.rankOf(0), { name: 'Pebble finder', from: 0, next: E.RANKS[1] });
  E.RANKS.forEach(([from, name], i) => {
    assert.equal(E.rankOf(from).name, name);
    if (i) assert.equal(E.rankOf(from - 5).name, E.RANKS[i - 1][1]);
  });
  assert.equal(E.rankOf(E.MOST).next, null);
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
