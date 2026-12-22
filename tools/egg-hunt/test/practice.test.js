// The practice egg hunt (tools/egg-hunt/src/practice.js): fair, the same for the same seed, and never a prize.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { COLS, EGGS, ROWS, eggsLeft, lookUnder, newMeadow, stepsApart } from '../src/practice.js';

test('a meadow: twelve spots, three different eggs, the same for the same seed', () => {
  for (let seed = 0; seed < 300; seed += 1) {
    const m = newMeadow(seed);
    assert.equal(m.spots.length, COLS * ROWS);
    assert.equal(new Set(m.eggs).size, EGGS);
    assert.ok(m.eggs.every((e) => e >= 0 && e < m.spots.length));
  }
  assert.deepEqual(newMeadow(7), newMeadow(7));
  for (const bad of [-1, 1.5, NaN, '3']) assert.throws(() => newMeadow(bad), TypeError);
});

test('looking: warm and cold are true, an egg counts once, the same spot costs nothing', () => {
  for (let seed = 0; seed < 60; seed += 1) {
    let m = newMeadow(seed);
    for (let spot = 0; spot < m.spots.length && eggsLeft(m); spot += 1) {
      const before = m;
      const r = lookUnder(m, spot);
      m = r.meadow;
      assert.equal(r.egg, before.eggs.includes(spot));
      assert.equal(r.done, eggsLeft(m) === 0);
      if (!r.egg) {
        const near = Math.min(...m.eggs.filter((e) => !m.looked.includes(e)).map((e) => stepsApart(e, spot)));
        assert.match(r.says, near === 1 ? /Warm/ : near === 2 ? /closer/ : /Cold/);
      }
      assert.deepEqual(lookUnder(m, spot).meadow, m);
    }
    assert.equal(eggsLeft(m), 0);
  }
  assert.throws(() => lookUnder(newMeadow(1), 12), RangeError);
  assert.equal(stepsApart(0, 5), 1);
  assert.equal(stepsApart(3, 4), 3, 'the end of one row is not next to the start of the next');
});

test('the practice files read no node, touch no wallet and write text only', () => {
  for (const f of ['../src/practice.js', '../../../site/egg-hunt/practice.js']) {
    const code = readFileSync(new URL(f, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
    assert.doesNotMatch(code, /fetch\(|innerHTML|kondor|wallet\.js|localStorage|koilib|sign[A-Z]/);
  }
  const page = readFileSync(new URL('../../../site/egg-hunt/index.html', import.meta.url), 'utf8');
  assert.match(page, /PRACTICE · no wallet, no prize/);
});
