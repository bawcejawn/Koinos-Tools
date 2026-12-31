import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as E from '../src/copy-my-shot.js';
import { fingerprint } from '../scripts/fingerprint.js';

const { BALL, COURTS, H, PULL, RIM, HOOP, W, cleanPull, firstWrong, play, readShot, sameNearby, shoot, shotFields, step, words } = E;
/** Every third pull upwards, as a person could make it. */
function* pulls() { for (let x = -99; x <= 99; x += 3) for (let y = 0; y <= 99; y += 3) { const p = cleanPull(x, y); if (p && p[0] === x && p[1] === y) yield p; } }

test('the live courts play exactly as they always did, to the last bit (links people sent must keep working)', () => {
  // Never change this number for a court that is live. A new court at the end leaves it as it is, because it counts the first ten.
  assert.equal(fingerprint(E, 10), '32297b35 461');
});

test('only math that every browser rounds the same way', () => {
  const code = readFileSync(new URL('../src/copy-my-shot.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of code.matchAll(/Math\.(\w+)/g)) assert.ok(['sqrt', 'min', 'max', 'trunc'].includes(m[1]), `Math.${m[1]}`);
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

test('every court has plenty of ways in, with a straight one and some a friend can really copy', () => {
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
    assert.ok(routes.size >= 20 && routes.has(''), `${c.name}: ${routes.size} ways`);
    const most = [...routes].filter(([r]) => r).sort((a, b) => b[1].length - a[1].length)[0];
    assert.ok(most[1].some((p) => sameNearby(i, p, most[0]) > 0.2), `${c.name}: ${most[0]}`);
  }
});

test('a shot goes in only from above, through the hoop', () => {
  for (const p of pulls()) {
    const s = shoot(3, p);
    let y = s.y;
    while (!s.done) { y = s.y; step(s); }
    if (s.made) { assert.ok(y < COURTS[3].hoop[1] && s.y >= COURTS[3].hoop[1]); assert.ok(Math.abs(s.x - COURTS[3].hoop[0]) < HOOP); }
  }
});

test('a dare link: the shot reads back, and anything else is no dare', () => {
  const shot = { court: 0, pull: [36, 90], turn: 4 };
  const f = shotFields(shot).map(String);
  assert.deepEqual(f, ['1', '136', '190', '4']);
  assert.deepEqual(readShot(f), shot);
  assert.equal(shotFields({ ...shot, turn: 5000 })[3], 999);
  assert.ok(!play(0, [20, 20]).made);
  const bad = [null, [], ['1', '136', '190'], ['1', '136', '190', '0'], ['0', '136', '190', '1'], ['99', '136', '190', '1'], ['1', '120', '120', '1'],
    ['1', '100', '100', '1'], ['1', '999', '999', '1'], ['1', '1e2', '190', '1'], ['<b>', '136', '190', '1'], ['1', '136', '190', '-1'], [...f, '1']];
  for (const b of bad) assert.equal(readShot(b), null, JSON.stringify(b));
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
  assert.equal(words('LT1', false), 'Off the left wall, roof and pink button, and in');
  assert.equal(words('LTRF', false), '4 bounces and in');
  for (const c of COURTS) assert.ok(c.bumpers.length <= 3 && c.planks.length <= 3, c.name);
});
