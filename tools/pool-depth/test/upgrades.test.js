// Pool depth upgrades (2026-12-11): how much a sale moves the price, sorting and filtering.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrangePools, sellBeforeDrop } from '../src/depth.js';

test('sell before a 5% drop: a constant-product pool pays about 2.5% of its KOIN', () => {
  assert.equal(sellBeforeDrop(10_000, 5), 253); // 10,000 x (1 - sqrt(0.95)) = 253.2
  assert.equal(sellBeforeDrop(10_000, 10), 513);
  // Check against the pool math: after paying it out, the price is 95% of before.
  const k = 10_000; const t = 1_000; const out = k * (1 - Math.sqrt(0.95));
  const t2 = (k * t) / (k - out);
  assert.ok(Math.abs(((k - out) / t2) / (k / t) - 0.95) < 1e-9);
  for (const bad of [0, -5, NaN, Infinity]) assert.equal(sellBeforeDrop(bad), 0);
  assert.equal(sellBeforeDrop(100, 0), 0);
  assert.equal(sellBeforeDrop(100, 100), 0);
});

test('pools: filter by symbol, token or contract; most KOIN first or by name', () => {
  const pools = [
    { id: 'a', symbol: 'UP', token: '1Up', contract: '1Pool', koin: 50 },
    { id: 'b', symbol: 'vUSDT', token: '1Usd', contract: '1Pair', koin: 900 },
    { id: 'c', symbol: null, token: '1Zed', contract: '1Other', koin: 5 },
  ];
  assert.deepEqual(arrangePools(pools).map((p) => p.id), ['b', 'a', 'c']);
  assert.deepEqual(arrangePools(pools, { order: 'name' }).map((p) => p.id), ['c', 'a', 'b']);
  assert.deepEqual(arrangePools(pools, { filter: 'usd' }).map((p) => p.id), ['b']);
  assert.deepEqual(arrangePools(pools, { filter: '1other' }).map((p) => p.id), ['c']);
  assert.deepEqual(arrangePools(pools, { filter: '  ' }).length, 3);
  assert.equal(pools[0].id, 'a', 'the list given is not changed');
});
