import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OLD_MS, ageWords, isOld } from '../src/age.js';

test('ages read the same everywhere, and a clock that runs behind never shows a negative age', () => {
  const now = Date.UTC(2026, 11, 22);
  const at = (minutes) => ageWords(now - minutes * 60_000, now);
  assert.deepEqual([at(0), at(1), at(12), at(89), at(90), at(300), at(47 * 60), at(48 * 60), at(16 * 24 * 60)],
    ['just now', 'just now', '12 min ago', '89 min ago', '2 hours ago', '5 hours ago', '47 hours ago', '2 days ago', '16 days ago']);
  assert.equal(at(-30), 'just now');
  assert.equal(ageWords(NaN, now), '');
  assert.equal(ageWords(undefined, now), '');
});

test('old means past the limit, or no date at all', () => {
  const now = Date.UTC(2026, 11, 22);
  assert.equal(isOld(now - OLD_MS, { now }), false);
  assert.equal(isOld(now - OLD_MS - 1, { now }), true);
  assert.equal(isOld(undefined, { now }), true);
  assert.equal(isOld(now - 7200_000, { now, after: 3600_000 }), true);
});
