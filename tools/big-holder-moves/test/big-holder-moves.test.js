// Big holder moves: decoding a token's moves, big ones by share of supply, sells and buys by pool, paging, times.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createReader } from '../../kit/src/chain-read.js';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { AFP_POOL, ENTRY, bigMoves, kindOf, movesOf, newState, poolsOf, poolsUnread, scanTokens, soldAndBought, readMoves, readToken, shareOf, tally, addTimes } from '../src/big-holder-moves.js';
import { run } from '../src/cli.js';

const T = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const A = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const B = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const PAIR = '12FqMpLhEVTroKxkZ1Vz1NoDgiD7ikMYH7';
const ev = (name, fields, source = T) => ({ source, name, data: bytesToBase64url(encodeMessage(fields)) });
const transfer = (from, to, v, source) => ev('token.transfer_event', [[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(v)]], source);
const mint = (to, v) => ev('koinos.contracts.token.mint_event', [[1, base58Decode(to)], [2, BigInt(v)]]);
const burn = (from, v) => ev('token.burn_event', [[1, base58Decode(from)], [2, BigInt(v)]]);
const num = (n) => bytesToBase64url(n ? encodeMessage([[1, BigInt(n)]]) : new Uint8Array());
const text = (s) => bytesToBase64url(encodeMessage([[1, new TextEncoder().encode(s)]]));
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

// 1,200 entries: entry n moves n coins A->B; entry 1000 a big sell into AFP, 900 a big buy out of a KoinDX pair,
// 800 reverted (big), 700 a big burn, 0 the mint of 1,000,000.
const ENTRIES = Array.from({ length: 1200 }, (_, n) => {
  const events = n === 0 ? [mint(A, 1_000_000)] : n === 1000 ? [transfer(A, AFP_POOL, 20_000)] : n === 900 ? [transfer(PAIR, B, 30_000)] : n === 800 ? [transfer(A, B, 50_000)] : n === 700 ? [burn(A, 10_000)] : [transfer(A, B, 1), transfer(A, B, 999_999, B)];
  return { ...(n ? { seq_num: String(n) } : {}), trx: { transaction: { id: TX(n) }, receipt: { reverted: n === 800, events } } };
}).reverse();
const answers = {
  'chain.read_contract': (p) => ({ result: p.entry_point === ENTRY.totalSupply ? num(1_000_000) : p.entry_point === ENTRY.symbol ? text('TST') : num(2) }),
  'account_history.get_account_history': (p) => ({ values: ENTRIES.filter((e) => Number(e.seq_num ?? 0) <= Number(p.seq_num ?? 1e9)).slice(0, p.limit) }),
  'transaction_store.get_transactions_by_id': (p) => ({ transactions: [{ containing_blocks: [`0xb${p.transaction_ids[0]}`] }] }),
  'block_store.get_blocks_by_id': (p) => ({ block_items: [{ block: { header: { timestamp: String(1_700_000_000_000 + Number.parseInt(p.block_ids[0].slice(9), 16)) } } }] }),
};

test('moves: transfers, mints and burns of this token only; reverted skipped; newest first', () => {
  const moves = movesOf(ENTRIES.slice(195, 205), T);
  assert.deepEqual(moves.map((m) => m.seq), [1004, 1003, 1002, 1001, 1000, 999, 998, 997, 996, 995].filter((s) => s !== 800));
  assert.deepEqual(moves.find((m) => m.seq === 1000), { seq: 1000, tx: TX(1000), time: null, kind: 'transfer', from: A, to: AFP_POOL, value: 20_000n });
  assert.deepEqual(movesOf([ENTRIES.at(-1)], T)[0], { seq: 0, tx: TX(0), time: null, kind: 'mint', from: null, to: A, value: 1_000_000n });
  assert.deepEqual(movesOf([ENTRIES.find((e) => e.seq_num === '800')], T), []);
  assert.deepEqual(movesOf([{ trx: { receipt: { events: [{ source: T, name: 'token.transfer_event', data: '!!' }] } } }], T), []);
});

test('big moves by share of supply; sells into a pool, buys out of one', () => {
  const pairs = { pairs: { [PAIR]: [T, B], '1KRnT95gSFLox2arT5bAu5GaL5waQBWT4W': [B, A] } };
  const pools = poolsOf(T, pairs);
  assert.deepEqual([...pools], [AFP_POOL, PAIR]);
  const moves = movesOf(ENTRIES, T);
  const big = bigMoves(moves, 1_000_000n, 0.005);
  assert.deepEqual(big.map((m) => [m.seq, kindOf(m, pools)]), [[1000, 'sell'], [900, 'buy'], [700, 'burn'], [0, 'mint']]);
  assert.deepEqual(tally(big, pools), { sell: 1, buy: 1, move: 0, mint: 1, burn: 1 });
  assert.equal(shareOf(20_000n, 1_000_000n), 0.02);
  assert.equal(shareOf(5n, 0n), 0);
  assert.equal(kindOf({ kind: 'transfer', from: AFP_POOL, to: PAIR }, pools), 'move');
});

test('reading: pages of history newest first, 2,000 a step, until the start; times for big moves; read calls only', async () => {
  const calls = [];
  const reader = createReader({ fetch: fakeFetch(answers, calls) });
  assert.deepEqual(await readToken(reader, T), { symbol: 'TST', decimals: 2, supply: 1_000_000n });
  const state = newState(T);
  await readMoves(reader, state, { step: 1000 });
  assert.equal(state.read, 1000);
  assert.equal(state.done, false);
  assert.equal(state.next, 200);
  await readMoves(reader, state, { step: 1000 });
  assert.equal(state.read, 1200);
  assert.equal(state.done, true);
  const big = bigMoves(state.moves, 1_000_000n, 0.005);
  await addTimes(reader, big);
  assert.ok(big.every((m) => m.time >= 1_700_000_000_000));
  assert.ok(calls.every((c) => ['chain.read_contract', 'account_history.get_account_history', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id'].includes(c.method)));
});

test('the command line prints the big moves; bad settings are refused', async () => {
  const lines = [];
  const reader = createReader({ fetch: fakeFetch(answers) });
  const big = await run({ token: T, min: 1, reader, log: (l) => lines.push(l) });
  assert.equal(big.length, 4);
  assert.match(lines[0], /TST: 4 moves of 1% or more in the last 1200 history entries/);
  assert.ok(lines.some((l) => /most likely a sell.*200 \(2\.00%\)/.test(l)));
  await assert.rejects(run({ token: T, min: 0, reader }), /percent/);
  await assert.rejects(run({ token: T, entries: 0, reader }), /entries/);
});

test('lost reads are errors: decimals are never guessed as 0, and missing history is never "all of it"', async () => {
  const quick = { retries: 0, nodes: ['https://a.example'] };
  const only = (over) => createReader({ ...quick, fetch: async (url, init) => over(JSON.parse(init.body)) ?? fakeFetch(answers)(url, init) });
  const noDecimals = (reply) => only(({ params }) => (params?.entry_point === ENTRY.decimals ? reply() : null));
  await assert.rejects(readToken(noDecimals(() => new Response('', { status: 503 })), T), /No node answered/);
  assert.equal((await readToken(noDecimals(() => new Response(JSON.stringify({ error: { message: 'no such method' } }))), T)).decimals, 0);
  const gap = only(({ method, params }) => (method === 'account_history.get_account_history' && Number(params.seq_num ?? 1e9) < 700 ? new Response('{"result":{}}') : null));
  const state = newState(T);
  await readMoves(gap, state, { step: 500 });
  state.next = 700;
  await assert.rejects(readMoves(gap, state), /no older history, but there is more/);
  assert.equal(state.done, false);
});

test('a KoinDX pool list that did not load is said, never counted as "sold none"', () => {
  assert.match(poolsUnread(true, undefined), /KoinDX pools did not load/);
  assert.match(poolsUnread(true, {}), /did not load/);
  assert.equal(poolsUnread(true, { pairs: {} }), '');
  assert.equal(poolsUnread(false, undefined), '', 'a test chain has no KoinDX list');
});

test('many tokens at once: most sold first, quiet ones counted, unread ones named and never called quiet', async () => {
  const history = { [T]: [transfer(A, AFP_POOL, 40_000)], [A]: [transfer(A, AFP_POOL, 30_000, A), transfer(PAIR, B, 90_000, A)], [B]: [transfer(A, B, 10, B)] };
  const reader = {
    readContract: async (_, entry) => (entry === ENTRY.totalSupply ? encodeMessage([[1, 1_000_000n]]) : new Uint8Array()),
    call: async (method, p) => {
      if (!method.includes('account_history')) throw new Error('no times');
      if (!history[p.address]) throw new Error('busy');
      return { values: [{ trx: { transaction: { id: TX(1) }, receipt: { events: history[p.address] } } }] };
    },
  };
  const seen = [];
  const tokens = [[A, 'AAA'], [B, 'BBB'], [PAIR, 'CCC'], [T, 'TTT']].map(([address, symbol]) => ({ address, symbol }));
  const r = await scanTokens(reader, tokens, { koindxPairs: { pairs: { [PAIR]: [A, B] } }, onProgress: (n, all) => seen.push(`${n}/${all}`) });
  assert.deepEqual(r.rows.map((x) => [x.symbol, x.sold, x.bought, x.big]), [['TTT', 0.04, 0, 1], ['AAA', 0.03, 0.09, 2]]);
  assert.equal(r.quiet, 1);
  assert.deepEqual(r.failed, ['CCC']);
  assert.deepEqual(seen, ['1/4', '2/4', '3/4', '4/4']);
  assert.deepEqual(soldAndBought([], new Set(), 0n), { sold: 0, bought: 0 });
});
