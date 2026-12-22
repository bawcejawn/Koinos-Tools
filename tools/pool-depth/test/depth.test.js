import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  HISTORY_FORMAT, MAINNET, RULES, appendHistory, candidates, changes, describeDrop, emptyHistory, findDrops,
  historyEntry, latestFile, parseHistory, parseLatest, poolName, readDepth, verdict,
} from '../src/depth.js';
import { KOINDX_PAIR_IDS, fixtureFetch } from './fixtures.js';

const tokenList = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
const UP = '17t977jJZ7DYKPQsjqtStbpvmde1DditXW';
const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
const HOUR = 3600_000;

test('candidates: every non-LP token for A Few Pools, KoinDX main pairs first then the list\'s pool tokens', () => {
  const c = candidates(tokenList);
  assert.ok(c.afpTokens.includes(UP) && c.afpTokens.includes(VUSDT));
  assert.ok(!c.afpTokens.includes(MAINNET.koin));
  assert.deepEqual(c.koindxPairs.slice(0, 4), MAINNET.koindxPairs);
  assert.ok(c.koindxPairs.includes('1914pEZsFMmAUJ1BkPgRzhTSn8muxKgRYa'), 'a KOINDX-LP entry is a pair');
  assert.equal(new Set(c.koindxPairs).size, c.koindxPairs.length);
  assert.equal(c.symbols[UP], 'UP');
  assert.deepEqual(candidates({ tokens: [{ address: 'nope', symbol: 'X' }, { address: UP, symbol: '<b>UP</b>' }] }).symbols[UP], 'bUPb');
});

test('real mainnet answers: the A Few Pools KOIN pools first, then KoinDX, most KOIN first; pairs without KOIN skipped', async () => {
  const c = candidates(tokenList);
  const { fetchFn, calls } = fixtureFetch();
  const pairs = c.koindxPairs.filter((p) => KOINDX_PAIR_IDS.includes(p));
  const r = await readDepth({ url: 'https://api.koinos.io', afpTokens: c.afpTokens, koindxPairs: pairs, fetchFn });
  assert.deepEqual(r.problems, []);
  const afp = r.pools.filter((p) => p.venue === 'afp');
  assert.equal(afp.length, 5, 'A Few Pools has five KOIN pools (2026-12-06)');
  assert.ok(r.pools.findIndex((p) => p.venue === 'koindx') > afp.length - 1, 'A Few Pools first');
  for (const list of [afp, r.pools.filter((p) => p.venue === 'koindx')]) {
    for (let i = 1; i < list.length; i++) assert.ok(list[i - 1].koin >= list[i].koin, 'most KOIN first');
  }
  assert.ok(!r.pools.some((p) => ['137yyAEod6a3bbBc4JkBneW8zbvebebMXG', '13UCJdGDHK32v8Q89mwK6r442QczJMZfaA'].includes(p.contract)), 'no KOIN in those pairs');
  const usdt = r.pools.find((p) => p.id === `afp:${VUSDT}`);
  assert.ok(usdt.koin > 0n && usdt.other > 0n);
  assert.ok(calls.every((x) => x.method === 'chain.read_contract'));
});

test('a pool that can not be read is named and left out; the rest still show', async () => {
  const { fetchFn } = fixtureFetch({ fail: ['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN'] });
  const r = await readDepth({ url: 'x', afpTokens: [VUSDT], koindxPairs: ['1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN', '19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL'], fetchFn });
  assert.equal(r.pools.length, 2);
  assert.equal(r.problems.length, 1);
  assert.match(r.problems[0], /KoinDX pair 1E8Aj.*unexpected call/);
});

const pool = (id, koin) => ({ id, venue: id.split(':')[0], contract: id.split(':')[1], token: UP, koin: BigInt(koin) * 100_000_000n, other: 5n });
const A = `afp:${VUSDT}`;

test('drops: 30% or more below the 24-hour high, only for pools that held 1,000 KOIN, only within the window', () => {
  const t = 100 * HOUR;
  let h = emptyHistory();
  h = appendHistory(h, { t: t - 30 * HOUR, k: { [A]: 90_000 } }); // outside the window
  h = appendHistory(h, { t: t - 20 * HOUR, k: { [A]: 20_000, 'afp:1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG': 900 } });
  h = appendHistory(h, { t: t - 1 * HOUR, k: { [A]: 19_000 } });
  assert.deepEqual(findDrops(h, [pool(A, 14_000)], t), [{ id: A, high: 20_000, now: 14_000, pct: 30 }]);
  assert.deepEqual(findDrops(h, [pool(A, 14_001)], t), [], 'just under 30%');
  assert.deepEqual(findDrops(h, [pool('afp:1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG', 1)], t), [], 'small pools move a lot');
  assert.deepEqual(findDrops(h, [pool(A, 0)], t)[0].pct, 100);
  assert.deepEqual(findDrops(emptyHistory(), [pool(A, 0)], t), [], 'no history, no alarm');
  assert.deepEqual(changes(h, [pool(A, 14_000)], t), { [A]: { from: 20_000, to: 14_000, ms: 20 * HOUR } });
  const d = findDrops(h, [pool(A, 5_000)], t)[0];
  assert.equal(describeDrop(d, { ...pool(A, 5_000), symbol: 'vUSDT' }), 'KOIN / vUSDT on A Few Pools lost 75% of its KOIN: from 20,000 KOIN to 5,000 KOIN in the last 24 hours.');
});

test('history keeps two weeks and at most the set number of entries; files from the network are checked', () => {
  let h = emptyHistory();
  for (let i = 0; i < RULES.maxEntries + 10; i++) h = appendHistory(h, historyEntry(i * 60_000, [pool(A, 1)]));
  assert.equal(h.entries.length, RULES.maxEntries);
  h = appendHistory(h, historyEntry(RULES.keepMs * 2, [pool(A, 1)]));
  assert.equal(h.entries.length, 1, 'older than two weeks dropped');
  const parsed = parseHistory({
    format: HISTORY_FORMAT,
    entries: [
      { t: 5, k: { [A]: 10, 'evil:<img>': 1, [`afp:${UP}`]: -1, [`koindx:${UP}`]: 1.5 } },
      { t: 'x', k: {} }, null, { t: 2, k: [] }, { t: 1, k: { [A]: 3 } },
    ],
  });
  assert.deepEqual(parsed.entries, [{ t: 1, k: { [A]: 3 } }, { t: 5, k: { [A]: 10 } }]);
  assert.deepEqual(parseHistory({ format: 'other', entries: [] }), emptyHistory());
  assert.deepEqual(parseHistory(null), emptyHistory());
});

test('latest.json round trip; odd fields dropped; names fall back to a short address', () => {
  const p = pool(A, 123);
  const file = JSON.parse(JSON.stringify(latestFile({ t: 7, pools: [p], problems: [], drops: [{ id: A, high: 2000, now: 1000, pct: 50 }], symbols: { [UP]: 'UP' } })));
  const back = parseLatest(file);
  assert.equal(back.pools[0].koin, 123);
  assert.equal(back.pools[0].symbol, 'UP');
  assert.deepEqual(back.drops, [{ id: A, high: 2000, now: 1000, pct: 50 }]);
  file.pools.push({ ...file.pools[0], id: 'koindx:x' }, { ...file.pools[0], venue: 'koindx' }, { ...file.pools[0], other: '1e9' }, { ...file.pools[0], symbol: '<script>' });
  const again = parseLatest(file);
  assert.equal(again.pools.length, 2);
  assert.equal(again.pools[1].symbol, 'script');
  assert.equal(parseLatest({ format: 'x' }), null);
  assert.equal(poolName({ token: UP, symbol: null }), 'KOIN / 17t97…ditXW'.replace('ditXW', 'itXW'));
});

test('verdict: "no pool lost" only with a recent check, every pool read and a day of history for each', () => {
  const now = 1_800_000_000_000;
  const pools = [{ id: 'afp:a' }, { id: 'afp:b' }];
  const day = { ms: 20 * HOUR };
  const ok = { pools, drops: [], changes: { 'afp:a': day, 'afp:b': day }, unread: 0, checkedAt: now, now };
  assert.equal(verdict(ok).level, 'good');
  assert.match(verdict({ ...ok, drops: [{ id: 'afp:a' }] }).text, /Look before you swap: a pool lost/);
  assert.equal(verdict({ ...ok, drops: [{ id: 'afp:a' }] }).level, 'unsure');
  assert.match(verdict({ ...ok, checkedAt: now - 4 * HOUR }).text, /old/);
  assert.match(verdict({ ...ok, unread: 1 }).text, /1 pool could not be read/);
  for (const changes of [{}, { 'afp:a': day }, { 'afp:a': day, 'afp:b': { ms: HOUR } }]) assert.equal(verdict({ ...ok, changes }).level, 'unknown');
  assert.equal(verdict({ ...ok, pools: [], changes: {} }).level, 'unknown');
});
