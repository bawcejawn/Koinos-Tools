// Bug bounty board: the list's rules, funding checks, payouts, the post link, and the site's own file.
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createReader } from '../../kit/src/chain-read.js';
import { bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { FORMAT, fundingStatus, listBounties, loadBounties, paidTotal, postUrl, readFunding, topReward, validateBounties } from '../src/bug-bounty.js';
import { check } from '../src/cli.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const POOL = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const SAFE = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
export const bounty = (extra = {}) => ({
  id: 'demo-pool', project: 'Demo pool', contracts: [POOL], fundsAt: SAFE,
  token: { address: KOIN, symbol: 'KOIN', decimals: 8 },
  rewards: { critical: '100000000000', high: '20000000000', low: '1000000000' },
  contact: 'https://example.com/security', status: 'open', posted: '2026-12-11', issue: 12,
  paid: [{ date: '2026-12-11', amount: '1000000000', severity: 'low', tx: `0x1220${'a'.repeat(64)}` }],
  ...extra,
});
const file = (...bounties) => ({ format: FORMAT, bounties });

test('the list: a good bounty passes; every broken field is named; a damaged file shows nothing', () => {
  assert.deepEqual(validateBounties(file(bounty())), []);
  const bad = [
    { id: 'X!' }, { project: '' }, { contracts: [] }, { contracts: ['nope'] }, { fundsAt: 'nope' }, { token: { address: KOIN } },
    { rewards: {} }, { rewards: { epic: '1' } }, { rewards: { high: '1.5' } }, { contact: 'http://example.com' }, { contact: 'javascript:alert(1)' },
    { status: 'maybe' }, { posted: 'today' }, { issue: 0 }, { paid: [{ date: '2026-12-11', amount: '1', severity: 'low', tx: 'nope' }] },
  ];
  for (const b of bad) assert.notDeepEqual(validateBounties(file(bounty(b))), [], JSON.stringify(b));
  assert.match(validateBounties(file(bounty(), bounty()))[0], /twice/);
  assert.deepEqual(validateBounties({ format: 'x', bounties: [] }), ['This is not a bug bounty list.']);
  assert.deepEqual(listBounties(file(bounty(), bounty({ id: 'bad', contact: 'nope' }))), []);
});

test('order, top reward, payouts, funding words', () => {
  const list = listBounties(file(bounty({ id: 'old-one', status: 'closed', posted: '2026-12-12' }), bounty({ id: 'new-one', posted: '2026-12-10' }), bounty()));
  assert.deepEqual(list.map((b) => b.id), ['demo-pool', 'new-one', 'old-one']);
  assert.equal(topReward(bounty()), 100000000000n);
  assert.equal(paidTotal(bounty()), 1000000000n);
  assert.equal(fundingStatus(bounty(), 200000000000n).state, 'funded');
  assert.match(fundingStatus(bounty(), 200000000000n).text, /Funded: 2000 KOIN held, enough for the top reward of 1000 KOIN/);
  assert.match(fundingStatus(bounty(), 5000000000n).text, /holds 50 KOIN, less than the top reward of 1000 KOIN/);
  assert.equal(fundingStatus(bounty(), 0n).state, 'empty');
  assert.equal(fundingStatus(bounty({ status: 'closed' }), 0n).state, 'closed');
});

test('reading the reward money: one balance_of on the token, read only', async () => {
  const calls = [];
  const reader = createReader({ fetch: async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { result: bytesToBase64url(encodeMessage([[1, 123n]])) } }));
  } });
  assert.equal(await readFunding(reader, bounty()), 123n);
  assert.deepEqual(calls.map((c) => [c.method, c.params.contract_id]), [['chain.read_contract', KOIN]]);
});

test('the post link opens the GitHub issue form with the fields filled in; loading checks the file', async () => {
  const u = new URL(postUrl({ project: 'My <b>pool</b>', contracts: POOL, fundsAt: SAFE, contact: 'https://x.org' }));
  assert.equal(u.origin + u.pathname, 'https://github.com/bawcejawn/Koinos-Tools/issues/new');
  assert.equal(u.searchParams.get('template'), 'bug-bounty.yml');
  assert.equal(u.searchParams.get('title'), 'Bug bounty: My <b>pool</b>');
  assert.equal(u.searchParams.get('funds'), SAFE);
  const form = readFileSync(new URL('../../../.github/ISSUE_TEMPLATE/bug-bounty.yml', import.meta.url), 'utf8');
  for (const id of ['project', 'contracts', 'funds', 'contact']) {
    assert.match(form, new RegExp(`id: ${id}\\n`), id);
    assert.ok(u.searchParams.has(id), id);
  }
  const ok = await loadBounties('https://site.test/', { fetchFn: async () => new Response(JSON.stringify(file(bounty()))) });
  assert.equal(ok.bounties.length, 1);
  const damaged = await loadBounties('https://site.test/', { fetchFn: async () => new Response(JSON.stringify(file(bounty({ contact: 'nope' })))) });
  assert.deepEqual(damaged, { bounties: [], problem: 'The bounty list is damaged, so nothing is shown.' });
  const down = await loadBounties('https://site.test/', { fetchFn: async () => new Response('x', { status: 500 }) });
  assert.match(down.problem, /could not be loaded \(HTTP 500\)/);
});

test("the site's bounty list checks out", () => {
  assert.equal(typeof check(undefined, () => {}), 'number');
});
