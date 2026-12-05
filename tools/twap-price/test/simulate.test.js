import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SimPool, amountOut, attackStory, seededRandom } from '../src/simulate.js';
import { Q64, accumulate, q64ToDecimal, twapQ64 } from '../src/twap.js';

const E8 = 10n ** 8n;

test('constant-product output with the fee taken from the input', () => {
  assert.equal(amountOut(0n, 10n, 10n), 0n);
  assert.equal(amountOut(1000n, 0n, 10n), 0n);
  // 100 in, 0.3% fee, 1000/1000 pool: 99.7 * 1000 / 1099.7 = 90.66 -> 90
  assert.equal(amountOut(100n, 1000n, 1000n, 30n), 90n);
  assert.equal(amountOut(100n, 1000n, 1000n, 0n), 90n); // 100000/1100 = 90.9 -> 90
  assert.ok(amountOut(10n ** 30n, 10n, 10n) < 10n); // never the whole reserve
});

test('seeded random repeats', () => {
  const a = seededRandom(3), b = seededRandom(3);
  const xs = Array.from({ length: 5 }, a);
  assert.deepEqual(xs, Array.from({ length: 5 }, b));
  assert.ok(xs.every((x) => x >= 0 && x < 1));
});

test('the pool updates the totals with the OLD reserves before a trade', () => {
  const pool = new SimPool({ reserveA: 100n * E8, reserveB: 100n * E8, startS: 1000 });
  const start = pool.observe();
  pool.wait(100);
  pool.swap(true, 50n * E8); // the price falls right after 100 s at price 1
  const after = pool.observe();
  assert.equal(twapQ64(start, after, { minWindowS: 1 }).a, Q64); // exactly 1 for the 100 s
  // the stored state matches doing the steps by hand
  const byHand = { ...accumulate(start, 1100), reserve_a: after.reserve_a, reserve_b: after.reserve_b };
  assert.deepEqual(after, byHand);
});

test('pool refuses impossible trades and times', () => {
  const pool = new SimPool({ reserveA: 1000n, reserveB: 1000n });
  assert.throws(() => pool.swap(true, 1n), /too small/);
  assert.throws(() => pool.wait(-1), /whole number/);
  assert.throws(() => pool.wait(1.5), /whole number/);
  assert.throws(() => pool.observationAt(pool.nowS + 1n), /outside/);
  assert.throws(() => pool.observationAt(0), /outside/);
});

test('observationAt finds the totals between stored states', () => {
  const pool = new SimPool({ reserveA: 100n * E8, reserveB: 200n * E8, startS: 0 + 5000 });
  pool.wait(30);
  pool.swap(false, 1n * E8);
  pool.wait(30);
  const mid = pool.observationAt(5015);
  assert.equal(mid.time_s, '5015');
  assert.equal(twapQ64(pool.observationAt(5000), mid, { minWindowS: 1 }).a, 2n * Q64);
  assert.equal(pool.twap(10_000), twapQ64(pool.observationAt(5000), pool.observe(), { minWindowS: 1 }).a);
  const fresh = new SimPool({ reserveA: 4n, reserveB: 2n });
  assert.equal(fresh.twap(60), fresh.spot()); // no time has passed yet
});

test('the attack story: spot crashes, the 30-minute average barely moves', () => {
  const r = attackStory();
  const pct = (x, y) => Math.abs(Number(((x - y) * 10000n) / y)) / 100;
  assert.ok(pct(r.during.spot, r.before.spot) > 50, 'spot falls more than half');
  assert.ok(pct(r.during.twap, r.before.twap) < 1, 'average moves under 1%');
  assert.ok(r.points.length > 60);
  // same seed, same story
  assert.deepEqual(attackStory().points.map((p) => p.spot), r.points.map((p) => p.spot));
  // but holding the push for the whole window moves the average all the way
  const held = attackStory({ attack: { size: 0.5, holdS: 1800 } });
  assert.equal(q64ToDecimal(held.during.twap, 8, 8, 4), q64ToDecimal(held.during.spot, 8, 8, 4));
});
