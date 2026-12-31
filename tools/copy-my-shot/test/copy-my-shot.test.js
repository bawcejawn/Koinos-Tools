import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rng } from '../../../site/assets/dare.js';
import * as E from '../src/copy-my-shot.js';
import { fingerprint } from '../scripts/fingerprint.js';

const { BALL, COURTS, H, PULL, RIM, HOOP, W, cleanPull, dailyShot, firstWrong, hardness, play, readShot, sameNearby, shoot, shotFields, starsOf, step, words } = E;
/** Every third pull upwards, as a person could make it. */
function* pulls() { for (let x = -99; x <= 99; x += 3) for (let y = 0; y <= 99; y += 3) { const p = cleanPull(x, y); if (p && p[0] === x && p[1] === y) yield p; } }

test('the live courts play exactly as they always did, to the last bit (links people sent must keep working)', () => {
  // Never change this number for a court that is live. A new court at the end leaves it as it is, because it counts the first twenty.
  assert.equal(fingerprint(E, 20), '9acea8bb 1045');
});

test('only math that every browser rounds the same way', () => {
  const code = readFileSync(new URL('../src/copy-my-shot.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of code.matchAll(/Math\.(\w+)/g)) assert.ok(['sqrt', 'min', 'max', 'trunc', 'floor'].includes(m[1]), `Math.${m[1]}`);
  assert.doesNotMatch(code, /\*\*|Date|performance|random/);
});

test('a pull: whole numbers, never too long, and a slip of the finger is no shot', () => {
  assert.deepEqual(cleanPull(36.9, 90.2), [36, 90]);
  assert.deepEqual(cleanPull(-300, 400), [-60, 80]);
  for (const bad of [[0, 0], [5, 5], [NaN, 50], [Infinity, 0]]) assert.equal(cleanPull(...bad), null, String(bad));
  for (let i = 0; i < 500; i += 1) {
    const p = cleanPull((i * 97) % 700 - 350, (i * 53) % 700 - 350);
    if (!p) continue;
    assert.ok(p[0] * p[0] + p[1] * p[1] <= PULL * PULL);
    assert.deepEqual(cleanPull(...p), p, 'reading it back from a link changes nothing');
    assert.ok(!Object.is(p[0], -0) && !Object.is(p[1], -0));
  }
});

test('every court: the parts fit, the ball starts free and stays inside, every shot ends', () => {
  for (const [i, c] of COURTS.entries()) {
    const free = (x, y, r) => assert.ok(x >= r && x <= W - r && y >= r && y <= H - r, `${c.name}: ${x},${y}`);
    free(...c.ball, BALL); free(...c.hoop, HOOP + RIM);
    for (const [x, y, r] of c.bumpers) { free(x, y, r); assert.ok(Math.hypot(x - c.ball[0], y - c.ball[1]) > r + BALL, c.name); }
    for (const [x1, y1, x2, y2] of c.planks) { free(x1, y1, 5); free(x2, y2, 5); }
    if (c.portals) for (const d of [0, 2]) free(c.portals[d], c.portals[d + 1], 24);
    for (const p of pulls()) {
      if ((p[0] + p[1]) % 4) continue;
      const s = shoot(i, p);
      while (!s.done) {
        step(s);
        assert.ok(s.x >= -20 && s.x <= W + 20 && s.y >= -20 && s.y <= H + 20, `${c.name} ${p}: ${s.x},${s.y}`);
      }
      assert.ok(s.tick <= 1080);
      assert.deepEqual(step(s), [], 'a ball that is done stays done');
    }
  }
});

test('every court has plenty of ways in, some of them ones a friend can really copy', () => {
  for (const [i, c] of COURTS.entries()) {
    const routes = new Map();
    let all = 0;
    let made = 0;
    for (const p of pulls()) {
      all += 1;
      const s = play(i, p);
      if (!s.made) continue;
      made += 1;
      routes.set(s.route, [...(routes.get(s.route) ?? []), p]);
    }
    assert.ok(made / all > 0.07, `${c.name}: ${made} of ${all}`);
    assert.ok(routes.size >= 20, `${c.name}: ${routes.size} ways`);
    const most = [...routes].filter(([r]) => r).sort((a, b) => b[1].length - a[1].length)[0];
    assert.ok(most[1].some((p) => sameNearby(i, p, most[0]) > 0.2), `${c.name}: ${most[0]}`);
  }
});

test('a shot goes in only from above, through the hoop', () => {
  for (const p of pulls()) {
    const s = shoot(1, p);
    let y = s.y;
    while (!s.done) { y = s.y; step(s); }
    if (s.made) { assert.ok(y < COURTS[1].hoop[1] && s.y >= COURTS[1].hoop[1]); assert.ok(Math.abs(s.x - COURTS[1].hoop[0]) < HOOP); }
  }
});

test('a dare link: the shot and the points read back, and anything else is no dare', () => {
  const shot = { court: 0, pull: [36, 90], me: 2, you: 1 };
  const f = shotFields(shot).map(String);
  assert.deepEqual(f, ['1', '136', '190', '2', '1']);
  assert.deepEqual(readShot(f), shot);
  assert.deepEqual(shotFields({ court: 0, pull: [36, 90] }).slice(3), [0, 0]);
  assert.ok(!play(0, [20, 20]).made);
  const bad = [null, [], f.slice(0, 4), ['0', ...f.slice(1)], ['99', ...f.slice(1)], ['1', '120', '120', '0', '0'], ['1', '100', '100', '0', '0'], ['1', '999', '999', '0', '0'],
    ['1', '1e2', '190', '0', '0'], ['<b>', '136', '190', '0', '0'], ['1', '136', '190', '-1', '0'], ['1', '136', '190', '3', '0'], ['1', '136', '190', '0', '3'], [...f, '1']];
  for (const b of bad) assert.equal(readShot(b), null, JSON.stringify(b));
});

test('stars and how hard a shot is', () => {
  assert.deepEqual(['', 'L', 'LT', 'LTR', 'LTRF', 'LTRFLTR'].map(starsOf), [1, 1, 2, 2, 3, 3]);
  assert.deepEqual([0.9, 0.4, 0.39, 0.12, 0.11, 0].map(hardness), ['Easy', 'Easy', 'Hard', 'Hard', 'Brutal', 'Brutal']);
});

test('all three stars can be won on every court', () => {
  for (const [i, c] of COURTS.entries()) {
    const most = Math.max(...[...pulls()].map((p) => play(i, p)).filter((s) => s.made).map((s) => starsOf(s.route)));
    assert.equal(most, 3, c.name);
  }
});

test("today's shot: the same for everyone on a day, 2 or 3 bounces, fair to copy, another one tomorrow", () => {
  const seen = new Set();
  for (let d = 1; d <= 28; d += 1) {
    const day = `copy-my-shot:2027-02-${String(d).padStart(2, '0')}`;
    const shot = dailyShot(rng(day));
    assert.deepEqual(dailyShot(rng(day)), shot);
    const s = play(shot.court, shot.pull);
    assert.ok(s.made && s.route.length >= 2 && s.route.length <= 3, day);
    assert.ok(sameNearby(shot.court, shot.pull, s.route) >= 0.25, day);
    seen.add(JSON.stringify(shot));
  }
  assert.ok(seen.size >= 27);
  assert.ok(play(...Object.values(dailyShot(() => 0))).made, 'there is always a shot');
});

test('glass breaks once and slows the ball; a portal moves it with the same speed; wind pushes', () => {
  const at = (name) => COURTS.findIndex((c) => c.name === name);
  const watch = (court, wanted) => {
    for (const p of pulls()) {
      const s = shoot(court, p);
      while (!s.done) { const was = { ...s }; const seen = step(s); if (seen.length === 1 && seen[0].id === wanted) return { was, s }; }
    }
    return assert.fail(wanted);
  };
  const speed = (s) => Math.hypot(s.vx, s.vy);
  const g = watch(at('Smash'), 'g');
  assert.deepEqual(g.s.broken, [0]);
  assert.ok(Math.abs(speed(g.s) / speed(g.was) - 0.8) < 0.05);
  while (!g.s.done) for (const t of step(g.s)) assert.notEqual(t.id, 'g', 'broken glass is gone');
  const p = watch(at('Portal'), 'P');
  const [x1, y1, x2, y2] = COURTS[at('Portal')].portals;
  assert.ok((p.s.x === x1 && p.s.y === y1) || (p.s.x === x2 && p.s.y === y2));
  assert.ok(Math.abs(speed(p.s) - speed(p.was)) < 0.06);
  step(p.s);
  assert.ok(p.s.inPortal, 'it does not jump straight back');
  const [w1, , w2, , push] = COURTS[at('Side Wind')].wind;
  const w = { ...shoot(at('Side Wind'), [0, 60]), x: (w1 + w2) / 2, y: 200, vx: 0, vy: 0 };
  step(w);
  assert.ok(Math.abs(w.vx - push) < 1e-9);
});

test('a try is compared bounce by bounce', () => {
  assert.equal(firstWrong('LT', ''), -1);
  assert.equal(firstWrong('LT', 'L'), -1);
  assert.equal(firstWrong('LT', 'LT'), -1);
  assert.equal(firstWrong('LT', 'LR'), 1);
  assert.equal(firstWrong('LT', 'LTF'), 2, 'one bounce too many');
  assert.equal(firstWrong('', 'L'), 0);
});

test('a shot in words', () => {
  assert.equal(words('', false), 'Nothing but net');
  assert.equal(words('', true), 'Straight in');
  assert.equal(words('T', false), 'Off the roof, and in');
  assert.equal(words('P', false), 'Through the portal, and in');
  assert.equal(words('LT1', false), 'Off the left wall, roof and pink button, and in');
  assert.equal(words('LTRF', false), '4 bounces and in');
  for (const c of COURTS) assert.ok(c.bumpers.length <= 3 && c.planks.length <= 3 && c.glass.length <= 3, c.name);
});
