import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAINNET, describeSources, fairPrice, formatUsd, readKoinUsd } from '../src/price.js';
import { fixtureFetch } from './fixtures.js';

test('the real mainnet pools give one fair price, A Few Pools listed first, and say which pools fed it', async () => {
  const { fetchFn, calls } = fixtureFetch();
  const r = await readKoinUsd({ url: 'https://api.koinos.io', fetchFn, dollarsOk: true });
  assert.equal(r.dollars, r.price);
  assert.deepEqual(r.sources.map((s) => s.id), ['afp-koin-vusdt', 'afp-koin-vusdc', 'koindx-koin-vusdt', 'koindx-koin-vusdc']);
  assert.ok(r.price > 0.005 && r.price < 0.05, String(r.price));
  for (const s of r.sources) {
    assert.ok(s.price > 0, s.id);
    assert.ok(s.weight > 0, s.id);
  }
  assert.ok(r.sources.some((s) => s.used));
  assert.ok(calls.every((c) => ['chain.read_contract'].includes(c.method)));
  const lines = describeSources(r);
  assert.equal(lines[0].label, 'A Few Pools KOIN/vUSDT');
  assert.match(lines[0].text, /^\$0\.0\d+ per KOIN, \$[\d,]+ in the pool\./);
});

test('a pool that can not be read is left out with the reason, the rest still give a price', async () => {
  const { fetchFn } = fixtureFetch({ fail: ['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN'] });
  const r = await readKoinUsd({ url: 'https://api.koinos.io', fetchFn });
  assert.ok(r.price > 0);
  const kdx = r.sources.find((s) => s.id === 'koindx-koin-vusdt');
  assert.equal(kdx.used, false);
  assert.match(kdx.why, /could not be read/);
});

const row = (id, koin, stable) => ({ id, label: id, venue: 'afp', koin: BigInt(Math.round(koin * 1e8)), stable: BigInt(Math.round(stable * 1e8)) });

test('weighted by money, drained pools skipped, far-off pools dropped, thin flagged', () => {
  // Deep pool at $0.015, a drained pool at $0.03 with $40 in it, a mid pool at $0.016, one way off at $0.02.
  const r = fairPrice([row('deep', 1_000_000, 15_000), row('drained', 666, 20), row('mid', 200_000, 3_200), row('off', 100_000, 2_000)]);
  assert.equal(r.price, 0.015);
  const by = Object.fromEntries(r.sources.map((s) => [s.id, s]));
  assert.match(by.drained.why, /too little money/);
  assert.match(by.off.why, /more than 15% from the others/);
  assert.equal(by.mid.used, true);
  assert.equal(r.thin, false);
  const one = fairPrice([row('only', 10_000, 150)]);
  assert.equal(one.thin, true, 'one pool alone is thin');
  const none = fairPrice([{ id: 'x', label: 'x', venue: 'afp', error: 'down' }, row('empty', 0, 0)]);
  assert.equal(none.price, null);
  assert.match(none.sources[1].why, /empty/);
  assert.equal(formatUsd(none.price), '–');
});

test('the pools are the deepest KOIN/stablecoin pools of both venues, A Few Pools first', () => {
  assert.deepEqual(MAINNET.pools.map((p) => p.venue), ['afp', 'afp', 'koindx', 'koindx']);
  assert.equal(formatUsd(1.234), '$1.23');
  assert.equal(formatUsd(0.0153456), '$0.01535');
});

test('test chains: pasted pool copies become the pool list, A Few Pools first, pairs take their other token', async () => {
  const { testPools, VUSDT, VUSDC } = await import('../src/price.js');
  const pools = testPools({ afp: MAINNET.pools[0].contract, stables: [VUSDT, VUSDC], pairs: ['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN'] });
  assert.deepEqual(pools.map((p) => p.venue), ['afp', 'afp', 'koindx']);
  assert.equal(pools[2].stable, null);
  assert.deepEqual(testPools({ stables: [VUSDT] }), [], 'no pool contract: no A Few Pools style pools');
  const { fetchFn } = fixtureFetch();
  const r = await readKoinUsd({ url: 'http://127.0.0.1:8280', pools, fetchFn });
  assert.equal(r.sources.length, 3);
  assert.ok(r.sources.every((s) => s.price > 0), JSON.stringify(r.sources));
});
