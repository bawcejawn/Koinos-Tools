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
  assert.deepEqual(Object.keys(FILTERS), ['all', 'tokens', 'verified', 'known', 'pairs', 'upgraded', 'unnamed']);
});

test('nothing typed: checked names open the list, never an unmarked copy of a famous coin', () => {
  const first = find(rows, '', { limit: 10 }).results;
  assert.ok(first.every((r) => r.verified || r.known), JSON.stringify(first.map((r) => r.symbol)));
  assert.ok(find(rows, '', { filter: 'known', limit: 10_000 }).results.every((r) => r.known));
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

test('an exact symbol beats a token that only contains the letters; a listed token is never called verified', () => {
  const btc = find(rows, 'btc').results.slice(0, 5).map((r) => r.symbol);
  assert.deepEqual(btc.slice(0, 4).map((x) => x.toUpperCase()), ['BTC', 'BTC', 'BTC', 'BTC']);
  // The token list's BTC is "unreviewed": it ranks first among the BTCs, but is not verified (live 2026-12-16 the
  // finder showed "Test Token (TTK), verified token" and "✓ Verified token" for unreviewed test tokens).
  const top = find(rows, 'btc').results[0];
  assert.equal(top.address, '15zQzktjXHPRstPYB9dqs6jUuCUCVvMGB9');
  assert.equal(top.verified, false);
  assert.equal(top.listed, true);
  assert.match(blurb(top), /not verified/);
  assert.doesNotMatch(top.label, /verified token/);
  const tt = find(rows, 'test token').results.find((r) => r.symbol === 'TTK');
  assert.equal(tt.verified, false);
  assert.match(tt.label, /not reviewed yet/);
  assert.equal(find(rows, 'koin').results.find((r) => r.address === '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK').verified, true, 'real KOIN stays verified');
});

// Items 58 and 59: family names and every function each code answers, from the contract audit.
const audit = read('site/known-contracts/code-audit.json');
const { auditFamilies } = await import('../../chain-memory/src/summary.js');
const { matchedFunctions } = await import('../src/find.js');
const withAudit = buildRows(index, knownLabels({ known: read('site/known-contracts/mainnet.json'), tokenList: read('site/token-list/mainnet.json'), audit }), auditFamilies(audit));

test('a function name finds every contract whose code answers it, and says so', () => {
  const { results, total } = find(withAudit, 'get_pool', { limit: 100 });
  const expected = audit.families.filter((f) => f.methods?.includes('get_pool')).reduce((n, f) => n + f.members, 0);
  assert.equal(total, expected);
  assert.ok(results.every((r) => r.methods.has('get_pool')));
  assert.deepEqual(matchedFunctions(results[0], 'get_pool'), ['get_pool']);
  assert.equal(find(rows, 'get_pool').total, 0, 'without the audit, function names are not searched');
});

test('family names from the audit: known names label every member, likely ones only describe', () => {
  const veive = audit.families.find((f) => f.name === 'Veive smart account 1.1.1');
  const { total, results } = find(withAudit, 'veive', { limit: 500 });
  assert.ok(total >= veive.members);
  assert.ok(results.filter((r) => veive.addresses.includes(r.address)).every((r) => r.known));
  const likely = audit.families.find((f) => f.confidence === 'likely' && !f.tokens);
  const row = withAudit.find((r) => r.address === likely.addresses[0]);
  assert.equal(row.known, false);
  assert.equal(row.family.confidence, 'likely');
  assert.match(blurb(row), /^Likely /);
  assert.equal(FILTERS.unnamed.test(row), false, 'a likely name is not "no name yet"');
});
