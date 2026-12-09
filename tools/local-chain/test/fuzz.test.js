import { test } from 'node:test';
import assert from 'node:assert/strict';
import { U64_MAX, makeRng, stressSeed } from '../src/fuzz.js';

test('the same seed gives the same sequence, another seed a different one', () => {
  const a = makeRng(42); const b = makeRng(42); const c = makeRng(43);
  const sa = Array.from({ length: 20 }, () => a.next());
  assert.deepEqual(sa, Array.from({ length: 20 }, () => b.next()));
  assert.notDeepEqual(sa, Array.from({ length: 20 }, () => c.next()));
  for (const x of sa) assert.ok(x >= 0 && x < 1);
});

test('int, pick and big stay inside their ranges, including past 2^53', () => {
  const r = makeRng(7);
  for (let i = 0; i < 2000; i++) {
    const n = r.int(-3, 5); assert.ok(n >= -3 && n <= 5 && Number.isInteger(n));
    assert.ok(['x', 'y'].includes(r.pick(['x', 'y'])));
    const g = r.big(2n ** 60n, U64_MAX); assert.ok(g >= 2n ** 60n && g <= U64_MAX);
    assert.equal(r.big(5n, 5n), 5n);
  }
  assert.throws(() => r.big(2n, 1n), RangeError);
});

test('edgeAmount hits the edges: 0, the exact balance, one more, the u64 maximum', () => {
  const r = makeRng(1);
  const seen = new Set();
  for (let i = 0; i < 3000; i++) seen.add(r.edgeAmount(500n));
  for (const want of [0n, 1n, 500n, 501n, 499n, U64_MAX]) assert.ok(seen.has(want), String(want));
});

test('stressSeed reads STRESS_SEED and refuses junk', () => {
  assert.equal(stressSeed({ STRESS_SEED: '1234' }), 1234);
  assert.throws(() => stressSeed({ STRESS_SEED: '12ab' }), /whole number/);
  const s = stressSeed({});
  assert.ok(Number.isInteger(s) && s >= 0);
});

test('edgeAmount never goes above the u64 maximum, even for a balance at the maximum', () => {
  const r = makeRng(1610430741);
  for (let i = 0; i < 3000; i++) assert.ok(r.edgeAmount(U64_MAX) <= U64_MAX);
});
