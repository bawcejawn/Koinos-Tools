import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  Q64, MOD128, MAX_U64, PriceFeedError, accumulate, deviationBps, join128, normalize, q64ToDecimal, q64ToNumber,
  q64ToSignificant, spotQ64, split128, twapQ64, u64,
} from '../src/twap.js';

const vectors = JSON.parse(readFileSync(new URL('../../../standards/twap-price/vectors.json', import.meta.url), 'utf8'));
const obs = (pa, pb, t, ra, rb, extra = {}) => {
  const a = split128(pa), b = split128(pb);
  return { price_a_hi: a.hi, price_a_lo: a.lo, price_b_hi: b.hi, price_b_lo: b.lo, time_s: t, reserve_a: ra, reserve_b: rb, ...extra };
};
const code = (c) => (e) => e instanceof PriceFeedError && e.code === c;

test('every published accumulate vector', () => {
  assert.ok(vectors.accumulate.length >= 10);
  for (const v of vectors.accumulate) {
    const got = accumulate(v.observation, v.now_s);
    for (const [k, want] of Object.entries(v.expected)) assert.equal(got[k], want, `${v.name}: ${k}`);
  }
});

test('every published twap vector', () => {
  for (const v of vectors.twap) {
    const r = twapQ64(v.start, v.end, { minWindowS: 1, requireTokens: false });
    assert.deepEqual({ a: r.a.toString(), b: r.b.toString(), seconds: r.seconds }, v.expected, v.name);
  }
});

test('vectors agree with plain arithmetic', () => {
  // price 200/100 = 2 for 10 s -> 20 * 2^64; the other way 0.5 for 10 s -> 5 * 2^64
  const r = accumulate(obs(0n, 0n, 1000, 100, 200), 1010);
  assert.equal(join128(r.price_a_hi, r.price_a_lo), 20n * Q64);
  assert.equal(join128(r.price_b_hi, r.price_b_lo), 5n * Q64);
  // 1/3 rounds down once per step, then is multiplied by the seconds
  const t = accumulate(obs(0n, 0n, 1000, 3, 1), 1007);
  assert.equal(join128(t.price_a_hi, t.price_a_lo), (Q64 / 3n) * 7n);
});

test('accumulate rules: clock start, same second, empty pool, wrap', () => {
  const started = accumulate(obs(0n, 0n, 0, 100, 200), 50);
  assert.equal(started.time_s, '50');
  assert.equal(join128(started.price_a_hi, started.price_a_lo), 0n);
  assert.deepEqual(accumulate(obs(9n, 9n, 50, 100, 200), 50), accumulate(obs(9n, 9n, 50, 100, 200), 40));
  const empty = accumulate(obs(9n, 9n, 50, 0, 200), 99);
  assert.equal(empty.time_s, '99');
  assert.equal(join128(empty.price_a_hi, empty.price_a_lo), 9n);
  const wrapped = accumulate(obs(MOD128 - 1n, 0n, 1, 1, 1), 2);
  assert.equal(join128(wrapped.price_a_hi, wrapped.price_a_lo), Q64 - 1n);
  // the input is never changed
  const input = obs(1n, 1n, 1, 1, 1);
  const copy = structuredClone(input);
  accumulate(input, 5);
  assert.deepEqual(input, copy);
});

test('largest reserves never overflow a step', () => {
  const r = accumulate(obs(0n, 0n, 1, MAX_U64, 1n), 2);
  assert.equal(join128(r.price_a_hi, r.price_a_lo), Q64 / MAX_U64); // = 1
  const big = accumulate(obs(0n, 0n, 1, 1n, MAX_U64), 2);
  assert.equal(join128(big.price_a_hi, big.price_a_lo), MAX_U64 * Q64);
});

test('twapQ64 refuses readings it cannot use', () => {
  const a = obs(0n, 0n, 1000, 100, 200, { token_a: 'X', token_b: 'Y' });
  const b = accumulate(a, 1100);
  assert.throws(() => twapQ64(b, a), code('no-time'));
  assert.throws(() => twapQ64(a, a), code('no-time'));
  assert.throws(() => twapQ64(a, accumulate(a, 1030)), code('window-too-short'));
  assert.throws(() => twapQ64(obs(0n, 0n, 0, 1, 1), b), code('not-started'));
  assert.throws(() => twapQ64(a, { ...b, token_a: 'Y', token_b: 'X' }), code('different-pair'));
  assert.throws(() => twapQ64(a, { ...b, token_a: '' , token_b: '' }), code('different-pair'));
  // rule R1: readings must name their tokens, unless the caller says it knows the order another way
  const bare = obs(0n, 0n, 1000, 100, 200);
  assert.throws(() => twapQ64(bare, accumulate(bare, 1100)), code('no-tokens'));
  assert.equal(twapQ64(bare, accumulate(bare, 1100), { requireTokens: false }).a, 2n * Q64);
  assert.equal(twapQ64(a, b).a, 2n * Q64);
  // byte tokens compare by content
  const bytesA = { ...a, token_a: new Uint8Array([1, 2]), token_b: new Uint8Array([3]) };
  const bytesB = { ...b, token_a: new Uint8Array([1, 2]), token_b: new Uint8Array([3]) };
  assert.equal(twapQ64(bytesA, bytesB).seconds, 100);
});

test('a price change is weighted by how long it held', () => {
  let o = obs(0n, 0n, 1000, 100, 100); // price 1
  o = accumulate(o, 1090);
  o = { ...o, reserve_b: '1000' }; // price 10 for the last 10 s
  const end = accumulate(o, 1100);
  const { a } = twapQ64(obs(0n, 0n, 1000, 100, 100), end, { requireTokens: false });
  assert.equal(q64ToDecimal(a, 8, 8, 4), '1.9000'); // (90 * 1 + 10 * 10) / 100
});

test('u64 reads strings, numbers and BigInts, and refuses anything else', () => {
  assert.equal(u64('18446744073709551615'), MAX_U64);
  assert.equal(u64(undefined), 0n);
  assert.equal(u64(5), 5n);
  for (const bad of ['18446744073709551616', '-1', '1.5', '0x10', 1.5, -1n, {}, '1e5', NaN]) {
    assert.throws(() => u64(bad), code('bad-number'), String(bad));
  }
  assert.throws(() => normalize(null), code('bad-observation'));
});

test('spot price and decimals', () => {
  assert.equal(spotQ64(0, 5), 0n);
  assert.equal(spotQ64(4, 2), Q64 / 2n);
  // KOIN (8 decimals) priced in a 6-decimal token: 1 KOIN = 100_000_000 base, 0.25 USD = 250_000 base
  const p = spotQ64(100_000_000n, 250_000n);
  assert.equal(q64ToDecimal(p, 8, 6, 4), '0.2500');
  assert.equal(q64ToDecimal(spotQ64(250_000n, 100_000_000n), 6, 8, 2), '4.00');
  assert.equal(q64ToDecimal(3n * Q64, 8, 8, 0), '3');
  assert.equal(q64ToDecimal(0n), '0.00000000');
  assert.equal(q64ToNumber(Q64 / 4n), 0.25);
  assert.throws(() => q64ToDecimal(1), code('bad-number'));
  assert.throws(() => q64ToDecimal(1n, 99), code('bad-number'));
});

test('deviation in basis points', () => {
  assert.equal(deviationBps(110n, 100n), 1000);
  assert.equal(deviationBps(45n, 100n), -5500);
  assert.throws(() => deviationBps(1n, 0n), code('bad-number'));
});

test('significant digits: small and large prices both readable', () => {
  assert.equal(q64ToSignificant(spotQ64(100_000_000n, 3_124n)), '0.0000312400');
  assert.equal(q64ToSignificant(spotQ64(1n, 2650n)), '2650.00');
  assert.equal(q64ToSignificant(4n * Q64), '4.00000');
  assert.equal(q64ToSignificant(spotQ64(1n, 123456789n)), '123456789');
  assert.equal(q64ToSignificant(0n), '0');
  assert.equal(q64ToSignificant(spotQ64(3n, 1n), 8, 8, 3), '0.333');
  assert.throws(() => q64ToSignificant(1n, 8, 8, 0), code('bad-number'));
});
