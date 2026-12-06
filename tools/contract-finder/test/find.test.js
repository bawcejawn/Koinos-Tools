import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FILTERS, blurb, buildRows, find, score } from '../src/find.js';
import { loadMemory } from '../../chain-memory/src/memory.js';
import { knownLabels } from '../../chain-memory/src/summary.js';

const { index } = loadMemory();
const read = (p) => JSON.parse(readFileSync(new URL(`../../../${p}`, import.meta.url), 'utf8'));
const labels = knownLabels({ known: read('site/known-contracts/mainnet.json'), tokenList: read('site/token-list/mainnet.json') });
const rows = buildRows(index, labels);
const LIVE_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const OLD_KOIN = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';

test('one row per contract', () => {
  assert.equal(rows.length, index.contracts.length);
});

test('"koin" finds the live, verified KOIN first, and flags the other one with the same name', () => {
  const { results } = find(rows, 'koin');
  assert.equal(results[0].address, LIVE_KOIN);
  assert.equal(results[0].verified, true);
  assert.equal(results[0].sameName, 1);
  assert.ok(results.some((r) => r.address === OLD_KOIN));
});

test('"btc" lists every BTC, with the count of look-alikes on each', () => {
  const btc = find(rows, 'BTC', { filter: 'tokens' }).results.filter((r) => r.symbol === 'BTC');
  assert.equal(btc.length, 4);
  for (const r of btc) assert.equal(r.sameName, 3);
});

test('an exact address wins; words must all match; case does not matter', () => {
  assert.equal(find(rows, LIVE_KOIN.toLowerCase()).results[0].address, LIVE_KOIN);
  assert.equal(score(rows[0], 'zzzz-not-there'), 0);
  assert.equal(find(rows, 'a few pools').results[0]?.known, true);
  assert.deepEqual(find(rows, 'KOIN').results.map((r) => r.address).slice(0, 2), find(rows, 'koin').results.map((r) => r.address).slice(0, 2));
});

test('filters', () => {
  assert.equal(find(rows, '', { filter: 'pairs', limit: 10_000 }).total, 664);
  assert.ok(find(rows, '', { filter: 'verified', limit: 10_000 }).results.every((r) => r.verified));
  assert.ok(find(rows, '', { filter: 'upgraded', limit: 10_000 }).results.every((r) => r.upgrades > 0));
  assert.equal(find(rows, '', { filter: 'upgraded', limit: 10_000 }).total, 180);
  assert.ok(find(rows, '', { filter: 'unnamed', limit: 10_000 }).results.every((r) => !r.isToken && !r.label));
  assert.equal(find(rows, '', { filter: 'nonsense' }).total, rows.length, 'an unknown filter shows everything');
  assert.deepEqual(Object.keys(FILTERS), ['all', 'tokens', 'verified', 'pairs', 'upgraded', 'unnamed']);
});

test('limit, and pool shares below real tokens for the same words', () => {
  const r = find(rows, '', { limit: 5 });
  assert.equal(r.results.length, 5);
  assert.equal(r.total, rows.length);
  const lp = find(rows, 'koindx');
  assert.equal(lp.results[0].isPair, false);
});

test('blurbs say where a name comes from', () => {
  assert.match(blurb(rows.find((r) => r.address === LIVE_KOIN)), /verified token list/);
  assert.match(blurb(rows.find((r) => r.isPair)), /KoinDX pool share/);
  assert.match(blurb({ isToken: true, tokenName: 'Bitcoin', symbol: 'BTC' }), /Calls itself Bitcoin \(BTC\)\. Not on our verified list/);
  assert.match(blurb({}), /no name for yet/);
});

test('an exact symbol beats a verified token that only contains the letters', () => {
  const btc = find(rows, 'btc').results.slice(0, 5).map((r) => r.symbol);
  assert.deepEqual(btc.slice(0, 4).map((x) => x.toUpperCase()), ['BTC', 'BTC', 'BTC', 'BTC']);
  assert.equal(find(rows, 'btc').results[0].verified, true, 'the verified BTC first');
});
