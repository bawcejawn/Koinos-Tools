// Event decoder: reading a contract's, a transaction's or a block's events, decoding only with checked ABIs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createReader } from '../../kit/src/chain-read.js';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { makeContext } from '../../tx-explainer/src/explain.js';
import { decodeEvents, eventsFile, filterEvents, parseQuery, readBlockEvents, readContractEvents, readTxEvents, shortName } from '../src/event-decoder.js';

const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const A = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const B = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';
const OTHER = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const kcs4 = JSON.parse(readFileSync(new URL('../../../site/abi-registry/abis/kcs4.json', import.meta.url), 'utf8'));
const transfer = (source, from, to, v, name = 'koinos.contracts.token.transfer_event') => ({ source, name, data: bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(v)]])), impacted: [to, from] });
const TX = (n) => `0x1220${String(n).padStart(64, '0')}`;

function fakeFetch(answers, calls = []) {
  return async (url, init) => {
    const { method, params } = JSON.parse(init.body);
    calls.push({ method, params });
    const result = typeof answers[method] === 'function' ? answers[method](params) : answers[method];
    if (result === undefined) return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, error: { message: 'unknown method' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
}

test('what the person typed: contract, transaction id, block number, or a plain error', async () => {
  assert.deepEqual(await parseQuery(` ${KOIN} `), { kind: 'contract', address: KOIN });
  assert.deepEqual(await parseQuery(TX(5).toUpperCase().replace('0X', '0x')), { kind: 'tx', id: TX(5) });
  assert.deepEqual(await parseQuery('41,649,700'), { kind: 'block', height: 41649700 });
  await assert.rejects(parseQuery(''), /Paste/);
  await assert.rejects(parseQuery('0'), /start at 1/);
  await assert.rejects(parseQuery('hello'), /not a Koinos address/);
});

test('a contract: only its own events, reverted entries skipped, paging back to the start; read calls only', async () => {
  const calls = [];
  const entries = [
    { seq_num: '3', trx: { transaction: { id: TX(3) }, receipt: { events: [transfer(KOIN, A, B, 5), transfer(OTHER, A, B, 9, 'token.transfer_event')] } } },
    { seq_num: '2', trx: { transaction: { id: TX(2) }, receipt: { reverted: true, events: [transfer(KOIN, A, B, 7)] } } },
    { seq_num: '1', block: { header: { height: '10' }, receipt: { events: [transfer(KOIN, B, A, 1)] } } },
    { trx: { transaction: { id: TX(0) }, receipt: { events: [transfer(KOIN, A, B, 2)] } } },
  ];
  const reader = createReader({ fetch: fakeFetch({
    'account_history.get_account_history': (p) => ({ values: entries.filter((e) => Number(e.seq_num ?? 0) <= Number(p.seq_num ?? 99)).slice(0, p.limit) }),
  }, calls) });
  const first = await readContractEvents(reader, KOIN, { entries: 2 });
  assert.deepEqual(first.items.map((i) => [i.tx, i.seq]), [[TX(3), 3]]);
  assert.equal(first.next, 2);
  const second = await readContractEvents(reader, KOIN, { before: first.next, entries: 2 });
  assert.deepEqual(second.items.map((i) => [i.tx, i.seq]), [[null, 1], [TX(0), 0]]);
  assert.equal(second.next, null);
  assert.deepEqual((await readContractEvents(reader, KOIN, { before: 0 })).items, []);
  assert.ok(calls.every((c) => c.method === 'account_history.get_account_history'));
});

test('decoding: token events in plain words with values; unknown events stay raw (never a chain ABI)', async () => {
  const ctx = makeContext({ abis: { kcs4 } });
  const rows = await decodeEvents(ctx, [
    { ...transfer(KOIN, A, B, 150_000_000), tx: TX(1) },
    { source: OTHER, name: 'pool.swap_event', data: 'CgEA', tx: TX(1) },
  ]);
  assert.equal(rows[0].decoded, true);
  assert.match(rows[0].text, new RegExp(`150000000 .*moved from ${A} to ${B}`));
  assert.equal(rows[0].args.value, '150000000');
  assert.equal(rows[1].decoded, false);
  assert.equal(rows[1].args, null);
  assert.match(rows[1].text, /no description to read it/);
  assert.deepEqual(filterEvents(rows, 'TRANSFER').length, 1);
  assert.deepEqual(filterEvents(rows, ' ').length, 2);
  assert.equal(shortName('koinos.contracts.token.transfer_event'), 'transfer_event');
  const file = eventsFile(rows, { query: KOIN, chainId: 'x', readAt: 'now' });
  assert.equal(file.standard, 'koinos-events/1');
  assert.deepEqual(Object.keys(file.events[0]), ['tx', 'seq', 'contract', 'name', 'data', 'decoded', 'args', 'text']);
});

test('a transaction and a block: their events in order; failed and missing ones in plain words', async () => {
  const receipt = { id: TX(7), events: [transfer(KOIN, A, B, 1), transfer(KOIN, B, A, 2)] };
  const reader = createReader({ fetch: fakeFetch({
    'transaction_store.get_transactions_by_id': (p) => ({ transactions: p.transaction_ids[0] === TX(7) || p.transaction_ids[0] === TX(8) ? [{ transaction: { id: p.transaction_ids[0] }, containing_blocks: ['0xb'] }] : [{}] }),
    'block_store.get_blocks_by_id': { block_items: [{ receipt: { transaction_receipts: [receipt, { id: TX(8), reverted: true, events: [transfer(KOIN, A, B, 3)] }] } }] },
    'chain.get_head_info': { head_topology: { height: '100', id: '0xhead' } },
    'block_store.get_blocks_by_height': (p) => (p.ancestor_start_height === '50' ? { block_items: [{ receipt: { transaction_receipts: [receipt, { id: TX(8), reverted: true, events: [transfer(KOIN, A, B, 3)] }], events: [transfer(KOIN, A, A, 4)] } }] } : {}),
  }) });
  assert.deepEqual((await readTxEvents(reader, TX(7))).items.map((i) => i.data), receipt.events.map((e) => e.data));
  assert.deepEqual(await readTxEvents(reader, TX(8)), { items: [], reverted: true });
  await assert.rejects(readTxEvents(reader, TX(9)), /does not know this transaction/);
  const block = await readBlockEvents(reader, 50);
  assert.deepEqual(block.items.map((i) => i.tx), [TX(7), TX(7), null]);
  await assert.rejects(readBlockEvents(reader, 101), /not made yet/);
});

test('eventsCsv: one row per event, raw data only when not decoded, no spreadsheet formulas', async () => {
  const { eventsCsv } = await import('../src/event-decoder.js');
  const csv = eventsCsv([
    { tx: '0x1220aa', source: '1K', name: 'token.transfer_event', text: '5 KOIN moved from 1a to 1b.', decoded: true, data: 'xx' },
    { tx: null, source: '1P', name: '=cmd', text: 'Event "x", with a comma.', decoded: false, data: 'CgE=' },
  ]);
  assert.equal(csv, 'transaction,contract,event,what it says,raw data\n0x1220aa,1K,token.transfer_event,5 KOIN moved from 1a to 1b.,\nblock reward,1P,\'=cmd,"Event ""x"", with a comma.",CgE=\n');
});
