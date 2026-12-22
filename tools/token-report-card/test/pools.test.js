// Token report card, Carl's 2026-12-10 fixes: every pool a token is in (A Few Pools and every KoinDX pair from
// koindx-pairs.json), how much sits in pools and staking read straight from the chain, reading every holder,
// and what hand-read code allows (a mint that works only once, no taxes, code nobody can replace).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { changesReason, poolReason, powersReason, readEveryHolder, readPools, reportCard, taxReason } from '../src/report.js';
import { fakeFetch } from './fake-node.js';
import { AFP, CITY_TOKEN, KOIN, KOINDX_OTHER, KOINDX_UP, KOINDX_UP_CITY, KOINDX_UP_VETH, STAKING, UP, VETH, WALLETS, addressFrom, mainnetState, pairsFile, siteFiles } from './fixtures.js';

const URL_ = 'https://api.koinos.io';
const E8 = 100000000n;
const byId = (card, id) => card.reasons.find((r) => r.id === id);
const run = (token, state, extra = {}) => reportCard({ url: URL_, token, fetchFn: fakeFetch(state), files: siteFiles({ pairs: pairsFile() }), ...extra });
const KOINCITY_SHA = 'ad3776a10baeca82b244292daef4217fc09071e1faa920838f1d979c9ea223dc';

test('every pool: A Few Pools, then every KoinDX pair holding the token (KOIN pairs first), not just the KOIN pair', async () => {
  const state = await mainnetState();
  const { pools, problems } = await readPools(URL_, UP, { pairsFile: pairsFile(), fetchFn: fakeFetch(state) });
  assert.deepEqual(problems, []);
  assert.deepEqual(pools.map((p) => p.address), [AFP, KOINDX_UP, KOINDX_UP_CITY, KOINDX_UP_VETH], 'A Few Pools, KOIN pair, then deepest');
  assert.ok(!pools.some((p) => p.address === KOINDX_OTHER), 'a pair without the token is left out');
  // The KoinDX lookup is not needed when the list has the token's KOIN pair.
  assert.ok(!state.calls.some((c) => c.params?.contract_id === '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s'));
});

test('every pool: with no pairs list, the KOIN pair is still found through KoinDX', async () => {
  const state = await mainnetState();
  const { pools } = await readPools(URL_, UP, { fetchFn: fakeFetch(state) });
  assert.deepEqual(pools.map((p) => p.address), [AFP, KOINDX_UP]);
});

test('every pool: a pair that fails to read is named; the others still count', async () => {
  const state = await mainnetState();
  state.down = [KOINDX_UP_CITY];
  const { pools, problems } = await readPools(URL_, UP, { pairsFile: pairsFile(), fetchFn: fakeFetch(state) });
  assert.deepEqual(pools.map((p) => p.address), [AFP, KOINDX_UP, KOINDX_UP_VETH]);
  assert.ok(problems.some((p) => p.startsWith(`KoinDX pair ${KOINDX_UP_CITY}`)));
});

test('every pool: KOIN reads none of its hundreds of KoinDX pairs', async () => {
  const state = await mainnetState();
  const { pools } = await readPools(URL_, KOIN, { pairsFile: pairsFile(), fetchFn: fakeFetch(state) });
  assert.ok(!pools.some((p) => p.venue === 'koindx'));
});

test('every pool: a token in too many pairs reads the first ones and says so', async () => {
  const state = await mainnetState();
  const { pools, problems } = await readPools(URL_, UP, { pairsFile: pairsFile(), fetchFn: fakeFetch(state), limits: { koindxPairs: 1 } });
  assert.equal(pools.filter((p) => p.venue === 'koindx').length, 1);
  assert.ok(problems.some((p) => /3 pairs hold this token; the first 1 were read/.test(p)));
});

test('pools reason: one line per venue, pools against other tokens counted, and the share of supply in pools', () => {
  const T = UP;
  const pools = [
    { venue: 'afp', tokens: [T, KOIN], reserves: [1n, 6_000n * E8] },
    { venue: 'koindx', tokens: [KOIN, T], reserves: [4_000n * E8, 1n] },
    { venue: 'koindx', tokens: [KOIN, T], reserves: [1_000n * E8, 1n] },
    { venue: 'koindx', tokens: [T, CITY_TOKEN], reserves: [1n, 1n] },
    { venue: 'koindx', tokens: [VETH, T], reserves: [1n, 1n] },
  ];
  const r = poolReason(T, pools, { held: { pools: 55n }, totalSupply: 100n });
  assert.equal(r.level, 'ok');
  assert.equal(r.title, 'Pools: about 11,000 KOIN deep');
  assert.match(r.detail, /^A Few Pools: about 6,000 KOIN on the other side\. KoinDX: about 5,000 KOIN on the other side across 2 pools, plus 2 pools against other tokens\./);
  assert.match(r.detail, /55% of the supply is in these pools\.$/);
  const only = poolReason(T, [{ venue: 'koindx', tokens: [T, CITY_TOKEN], reserves: [1n, 1n] }]);
  assert.equal(only.level, 'warn');
  assert.match(only.detail, /^KoinDX: 1 pool against other tokens\./);
});

test('report card: UP-like token: the share in every pool and in staking is read straight from the chain, even with a long history', async () => {
  const state = await mainnetState();
  // 12% in the real KoinCity staking contract (a known contract of kind staking).
  state.tokens[UP].balances[STAKING] = 12_000_000n * E8;
  state.code[STAKING] = { sha: '093f8e27ce12674eacb778ec4db69e18415ebe8f1587b0b94fb05e26e4471850' };
  const card = await run(UP, state, { limits: { historyEntries: 5 } });
  assert.equal(byId(card, 'holders').level, 'unknown', 'too long to grade');
  // A Few Pools holds 15M (its contract balance), KoinDX pairs 1M + 20M + 4M: 40M of 100M.
  assert.equal(card.held.pools, 40_000_000n * E8);
  assert.match(byId(card, 'pools').detail, /40% of the supply is in these pools\.$/);
  assert.match(byId(card, 'pools').detail, /KoinDX: about 5,000 KOIN on the other side, plus 2 pools against other tokens\./);
  assert.match(byId(card, 'locks').detail, /12% of the supply sits in staking and lock contracts \(KoinCity staking pools\)\./);
  assert.ok(card.notes.every((n) => !/Could not read/.test(n)), card.notes.join('\n'));
});

test('report card: a staking contract among the largest holders is not counted as a person', async () => {
  const state = await mainnetState();
  state.tokens[UP].balances[STAKING] = 60_000_000n * E8;
  state.tokens[UP].history.push({ ...state.tokens[UP].history[0], seq_num: '999', trx: { ...state.tokens[UP].history[0].trx, receipt: { events: [{ source: UP, name: 'token.transfer_event', impacted: [STAKING] }] } } });
  state.code[STAKING] = { sha: '093f8e27ce12674eacb778ec4db69e18415ebe8f1587b0b94fb05e26e4471850' };
  const card = await run(UP, state);
  assert.equal(card.holders.find((h) => h.address === STAKING)?.kind, 'staking');
  assert.equal(byId(card, 'holders').level, 'good', 'the staking contract is many people\'s coins, not one holder');
});

test('read every holder: the page can go on reading a long history, then holders are graded', async () => {
  const state = await mainnetState();
  const card = await run(UP, state, { limits: { historyEntries: 5 } });
  assert.equal(card.holdersComplete, false);
  assert.ok(card.historyLeft > 0);
  assert.equal(Object.keys(card).includes('history'), false, 'the reading state stays out of the card\'s data');
  const seen = [];
  await readEveryHolder(card, { onProgress: (read, total) => seen.push([read, total]) });
  assert.equal(card.holdersComplete, true);
  assert.equal(card.historyLeft, 0);
  assert.equal(byId(card, 'holders').level, 'good');
  assert.ok(seen.length >= 1 && seen.at(-1)[0] === seen.at(-1)[1]);
  assert.equal(card.reasons.filter((r) => r.id === 'holders').length, 1, 'replaced, not added twice');
  assert.ok(card.reasons.findIndex((r) => r.id === 'locks') < card.reasons.findIndex((r) => r.id === 'pools'), 'same order as before');
});

test('hand-read code: a mint that works only once, code nobody can replace, no taxes (KoinCity token template)', async () => {
  const state = await mainnetState();
  state.code[UP].upload = true; // uploaded with "authorizes upload": the chain asks its own code, which has no authorize
  const card = await run(UP, state, { files: siteFiles({ audit: true, pairs: pairsFile() }) });
  const changes = byId(card, 'changes');
  assert.equal(changes.level, 'good');
  assert.equal(changes.title, 'Changes: none, nobody can replace its code');
  const powers = byId(card, 'powers');
  assert.equal(powers.level, 'good');
  assert.equal(powers.title, 'Powers: no more coins can ever be made');
  assert.match(powers.detail, /the token supply is already minted/);
  assert.equal(byId(card, 'taxes').level, 'good');
  assert.match(byId(card, 'taxes').detail, /KoinCity token template, read by hand/);
  assert.equal(card.grade.letter, 'A');
  assert.ok(!card.improve.some((x) => ['changes', 'powers', 'taxes'].includes(x.id)));
});

test('hand-read code: the same code with its upload switch off can be replaced by its key; supply 0 can still be minted', async () => {
  const audit = siteFiles({ audit: true }).codeAudit;
  const family = audit.families.find((f) => f.codeSha256 === KOINCITY_SHA);
  const c = (upload) => ({ isContract: true, state: { system: false, flags: { upload } }, rule: { level: upload ? 'own-rules' : 'one-key', text: 'x' }, audit: family });
  assert.equal(changesReason(c(true)).level, 'good');
  assert.equal(changesReason(c(false)).level, 'warn', 'the switch is read now: a copy uploaded without it is up to its key');
  assert.equal(changesReason({ ...c(true), changedSinceChecked: true }).level, 'bad', 'a change with no notice still counts');
  const none = powersReason(c(true), null, { info: { totalSupply: '0' } });
  assert.equal(none.level, 'warn');
  assert.match(none.title, /can still be made/);
  assert.equal(powersReason(c(true), null, { info: { totalSupply: '5' }, address: family.addresses[0] }).level, 'good');
  // The same code at an address our whole-chain read does not cover: its supply is not called certain.
  for (const address of [null, KOINDX_OTHER]) {
    const unseen = powersReason(c(true), null, { info: { totalSupply: '5' }, address });
    assert.equal(unseen.level, 'warn');
    assert.match(unseen.title, /can't be fully confirmed/);
    assert.equal(unseen.noTop, true, 'never the top grade');
  }
  // A family with no hand-read facts is judged as before.
  const plain = { ...family, facts: undefined, powers: [{ id: 'mint', level: 'watch', words: 'Can create new coins (more supply).', functions: ['mint'] }] };
  assert.equal(powersReason({ ...c(true), audit: plain }, null, { info: { totalSupply: '5' } }).level, 'warn');
  assert.equal(taxReason(null, plain).level, 'unknown');
  assert.equal(taxReason(null, family).level, 'good');
  assert.equal(taxReason({ isLaunchToken: true, knownTemplate: null }, family).level, 'unknown', 'a launch-template claim is judged as one');
});

test('fixtures: new pair addresses are distinct', () => {
  const all = new Set([KOINDX_UP, KOINDX_UP_CITY, KOINDX_UP_VETH, KOINDX_OTHER, CITY_TOKEN, addressFrom('x'), ...WALLETS]);
  assert.equal(all.size, 6 + WALLETS.length);
});
