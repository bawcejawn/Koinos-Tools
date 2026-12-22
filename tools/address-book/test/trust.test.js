// Wallet trust check (item 73): wallet age and last activity before a deal, with a pretend node. No network, no keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addr, fakeNode, hex } from '../../wallet-scanner/test/fake-node.js';
import { MAINNET_CHAIN_ID, checkAddress, makeKnowledge } from '../src/address-book.js';
import { BRAND_NEW_DAYS, ageFindings, ageWords, dealCard, readAge } from '../src/trust.js';

const DAY = 86_400_000;
const NOW = Date.parse('2026-12-10T12:00:00Z');
const root = new URL('../../../', import.meta.url);
const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const knowledge = makeKnowledge({ chainId: MAINNET_CHAIN_ID, files: { tokenList: json('site/token-list/mainnet.json'), scamReports: json('site/report-scam/reports.json') } });

const txId = (n) => `0x1220${hex(`tx-${n}`)}`;
const blockId = (n) => `0x1220${hex(`block-${n}`)}`;
const entry = (seq, payer) => ({ seq_num: String(seq), trx: { transaction: { id: txId(seq), header: { payer }, operations: [] }, receipt: { events: [] } } });

// The scanner's pretend node, plus the transaction and block stores (for the times of entries).
// times: { [seq]: ms }.
function node(chain, times = {}) {
  const base = fakeNode(chain);
  const ok = (result) => ({ ok: true, status: 200, json: async () => ({ jsonrpc: '2.0', id: 1, result }) });
  const seqOf = (id) => Object.keys(times).find((s) => txId(s) === id);
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    if (method === 'transaction_store.get_transactions_by_id') {
      chain.calls.push({ method, params });
      return ok({ transactions: params.transaction_ids.filter(seqOf).map((id) => ({ transaction: { id }, containing_blocks: [blockId(seqOf(id))] })) });
    }
    if (method === 'block_store.get_blocks_by_id') {
      chain.calls.push({ method, params });
      const items = Object.entries(times).filter(([s]) => params.block_ids.includes(blockId(s)))
        .map(([s, ms]) => ({ block_id: blockId(s), block_height: String(100 + Number(s)), block: { header: { timestamp: String(ms), height: String(100 + Number(s)) } } }));
      return ok({ block_items: items });
    }
    return base(url, init);
  };
}

test('ageWords: days, months, years in plain words', () => {
  assert.equal(ageWords(3 * 3600_000), 'less than a day');
  assert.equal(ageWords(DAY), '1 day');
  assert.equal(ageWords(45 * DAY), '45 days');
  assert.equal(ageWords(152 * DAY), 'about 5 months');
  assert.equal(ageWords(800 * DAY), 'about 2 years');
});

test('readAge: the oldest and newest entries, with their block times (read only)', async () => {
  const W = addr('trader');
  const history = { [W]: [entry(4, W), entry(3, W), entry(2, W), entry(1, W), entry(0, W)] };
  const chain = { history };
  const age = await readAge('http://node', W, { fetchFn: node(chain, { 0: NOW - 400 * DAY, 4: NOW - 2 * DAY }) });
  assert.deepEqual(age, { entries: 5, first: NOW - 400 * DAY, last: NOW - 2 * DAY });
  const reads = chain.calls.filter((c) => c.method === 'account_history.get_account_history').map((c) => [c.params.ascending, c.params.limit, c.params.seq_num]);
  assert.deepEqual(reads, [[false, 1, undefined], [true, 1, '0']], 'two one-entry reads: newest, then oldest from seq 0');
  for (const c of chain.calls) assert.match(c.method, /^(account_history|transaction_store|block_store)\./);

  // One entry: one read. No history: nothing. Times the node can't place stay unknown. A failed read says so.
  const one = { history: { [W]: [entry(0, W)] } };
  assert.deepEqual(await readAge('http://node', W, { fetchFn: node(one, { 0: NOW - DAY }) }), { entries: 1, first: NOW - DAY, last: NOW - DAY });
  assert.equal(one.calls.filter((c) => c.method === 'account_history.get_account_history').length, 1);
  assert.deepEqual(await readAge('http://node', W, { fetchFn: node({ history: {} }) }), { entries: 0, first: null, last: null });
  assert.deepEqual(await readAge('http://node', W, { fetchFn: node({ history }) }), { entries: 5, first: null, last: null });
  assert.ok((await readAge('http://node', W, { fetchFn: node({ history, fail: { 'account_history.get_account_history': 'http' } }) })).error);
});

test('ageFindings: a brand-new wallet is amber before a deal; a young one is a note; contracts are never "brand new"', () => {
  const brandNew = ageFindings({ entries: 2, first: NOW - 2 * DAY, last: NOW - 3600_000 }, { now: NOW });
  assert.equal(brandNew[0].level, 'warning');
  assert.match(brandNew[0].text, /^First seen on Koinos 2 days ago \(2026-12-08\)\. A brand-new wallet: .*start with a small amount, or use escrow on A Few Pools\./i);
  assert.deepEqual(brandNew[1], { level: 'info', text: 'Last active today (2026-12-10).' });
  const young = ageFindings({ entries: 9, first: NOW - (BRAND_NEW_DAYS + 5) * DAY, last: NOW - 5 * DAY }, { now: NOW });
  assert.equal(young[0].level, 'info');
  assert.match(young[0].text, /A young wallet/);
  assert.match(young[1].text, /^Last active 5 days ago/);
  const old = ageFindings({ entries: 900, first: NOW - 500 * DAY, last: NOW - 200 * DAY }, { now: NOW });
  assert.deepEqual(old.map((x) => x.level), ['info', 'info']);
  assert.match(old[0].text, /^First seen on Koinos about 16 months ago \(2025-07-28\)\.$/);
  assert.equal(ageFindings({ entries: 1, first: NOW - DAY, last: NOW - DAY }, { isContract: true, now: NOW })[0].level, 'info');
  assert.deepEqual(ageFindings({ entries: 3, first: null, last: null }, { now: NOW }), [{ level: 'info', text: 'The node could not say when this address was first used.' }]);
  assert.deepEqual(ageFindings({ entries: 0, first: null, last: null }), []);
  assert.deepEqual(ageFindings({ error: 'x' }), []);
  assert.deepEqual(ageFindings(null), []);
});

test('dealCard: four plain rows, and a read that failed says so', () => {
  const rows = dealCard({ age: { entries: 5, first: NOW - 400 * DAY, last: NOW - 2 * DAY }, report: null, names: { main: 'sam', names: ['sam'] } }, { now: NOW });
  assert.deepEqual(rows, [
    { label: 'Wallet age', value: 'about 13 months (since 2025-11-05)' },
    { label: 'Last active', value: '2026-12-08' },
    { label: 'Scam reports', value: 'none on our checked list' },
    { label: '@name', value: '@sam' },
  ]);
  const bad = dealCard({ age: { error: 'busy' }, report: { issue: 4 } });
  assert.deepEqual(bad.map((r) => r.value), ['could not read', 'unknown', 'reported (checked report #4)', 'not read']);
  assert.deepEqual(dealCard({ age: { entries: 0, first: null, last: null }, names: { main: null, names: [] } }).map((r) => r.value), ['never used', 'never', 'none on our checked list', 'none']);
  assert.equal(dealCard({ reportsMissing: true })[2].value, 'our list did not load');
  assert.deepEqual(dealCard({}).map((r) => r.value), ['not read', 'unknown', 'none on our checked list', 'not read']);
});

test('check: a brand-new plain wallet is amber, with its age in the facts; an old one is not', async () => {
  const W = addr('fresh-seller');
  const chain = { history: { [W]: [entry(1, W), entry(0, W)] } };
  const r = await checkAddress(W, { url: 'http://node', chainId: 'local', knowledge, now: NOW, fetchFn: node(chain, { 0: NOW - DAY, 1: NOW - 3600_000 }) });
  assert.equal(r.verdict.level, 'warning');
  assert.deepEqual(r.facts.age, { entries: 2, first: NOW - DAY, last: NOW - 3600_000 });
  assert.ok(r.findings.some((f) => f.level === 'warning' && /A brand-new wallet/.test(f.text)));

  const OLD = addr('old-friend');
  const o = await checkAddress(OLD, { url: 'http://node', chainId: 'local', knowledge, now: NOW, fetchFn: node({ history: { [OLD]: [entry(1, OLD), entry(0, OLD)] } }, { 0: NOW - 700 * DAY, 1: NOW - 10 * DAY }) });
  assert.equal(o.verdict.level, 'ok');
  assert.ok(o.findings.some((f) => /^First seen on Koinos about 23 months ago/.test(f.text)));

  // Never used: no age read at all, and the card says "never used".
  const N = addr('nobody');
  const chainN = { history: {} };
  const n = await checkAddress(N, { url: 'http://node', chainId: 'local', knowledge, now: NOW, fetchFn: node(chainN) });
  assert.deepEqual(n.facts.age, { entries: 0, first: null, last: null });
  assert.equal(chainN.calls.filter((c) => c.method === 'account_history.get_account_history').length, 1);
});
