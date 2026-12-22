// The payment's confirm step: when the node's history lags, the receipt stored with the block counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { KOIN } from '../src/request.js';
import { HOLD_MS, arrivedInReceipt, blockReceipt, buildPayOperation, payRequest, verifyPayTransaction, recallSent, rememberSent, withMyPayments } from '../src/pay.js';
import { checkRequest, MAINNET_CHAIN_ID } from '../src/request.js';
import { payEntry } from './helpers.js';
import { addressFrom } from '../../token-report-card/test/fixtures.js';

const SAM = addressFrom('pay-sam');
const JO = addressFrom('pay-jo');
const MIA = addressFrom('pay-mia');
const E8 = 100000000n;
const target = { token: KOIN, from: JO, to: SAM, raw: 6n * E8 };
const receiptOf = async (options) => (await payEntry(1, options)).trx.receipt;

test('arrivedInReceipt counts only the token\'s transfer from the payer to the payee, capped at what was due', async () => {
  assert.equal(arrivedInReceipt(await receiptOf({ value: 6n * E8 }), target), 6n * E8);
  assert.equal(arrivedInReceipt(await receiptOf({ value: 6n * E8, arrived: 5n * E8 }), target), 5n * E8, 'a taxed token: what arrived');
  assert.equal(arrivedInReceipt(await receiptOf({ value: 9n * E8 }), target), 6n * E8, 'capped');
  assert.equal(arrivedInReceipt(await receiptOf({ value: 6n * E8, to: MIA }), target), 0n, 'to someone else');
  assert.equal(arrivedInReceipt(await receiptOf({ value: 6n * E8, from: MIA }), target), 0n, 'from someone else');
  assert.equal(arrivedInReceipt(await receiptOf({ value: 6n * E8, token: addressFrom('other') }), target), 0n, 'another token');
  assert.equal(arrivedInReceipt({ reverted: true, events: (await receiptOf({ value: 6n * E8 })).events }, target), 0n, 'reverted');
  assert.equal(arrivedInReceipt(null, target), 0n);
  assert.equal(arrivedInReceipt({ events: 'junk' }, target), 0n);
});

test('blockReceipt reads the receipt the block holds, by transaction id', async () => {
  const calls = [];
  const provider = {
    async call(method, params) {
      calls.push({ method, params });
      return { block_items: [{ receipt: { transaction_receipts: [{ id: '0xaa', events: [] }, { id: '0xbb', events: ['x'] }] } }] };
    },
  };
  assert.deepEqual(await blockReceipt(provider, '0x12', '0xbb'), { id: '0xbb', events: ['x'] });
  assert.equal(await blockReceipt(provider, '0x12', '0xcc'), null);
  assert.equal(await blockReceipt(provider, undefined, '0xbb'), null);
  assert.deepEqual(calls[0], { method: 'block_store.get_blocks_by_id', params: { block_ids: ['0x12'], return_block: false, return_receipt: true } });
});

test('verifyPayTransaction refuses every change a wallet could make', async () => {
  const id = 'AbCdEfGh1234';
  const t = { token: KOIN, from: JO, to: SAM, raw: 6n * E8, id };
  const op = await buildPayOperation(t);
  const header = { chain_id: 'test-chain', rc_limit: '100', nonce: 'KAE=', payer: JO, operation_merkle_root: 'root' };
  const good = () => JSON.parse(JSON.stringify({ header, operations: [op] }));
  const expect = { chainId: 'test-chain', network: 'test', operation: JSON.parse(JSON.stringify(op)), header };
  await verifyPayTransaction(good(), t, expect);
  const refused = async (change, why) => {
    const tx = good();
    await change(tx);
    await assert.rejects(verifyPayTransaction(tx, t, expect), why);
  };
  await refused((tx) => { tx.header.payer = MIA; }, /another account pays/);
  await refused((tx) => { tx.header.payee = MIA; }, /another account is its payee/);
  await refused((tx) => { tx.header.chain_id = 'other'; }, /another chain/);
  await refused((tx) => { tx.header.rc_limit = '999'; }, /changed its rc_limit/);
  await refused((tx) => { tx.header.nonce = 'KAI='; }, /changed its nonce/);
  await refused((tx) => { tx.operations.push(tx.operations[0]); }, /exactly one operation/);
  await refused((tx) => { tx.operations = []; }, /exactly one operation/);
  await refused((tx) => { tx.operations[0].upload_contract = {}; }, /not a contract call/);
  await refused((tx) => { tx.operations[0].call_contract.extra = 1; }, /extra parts/);
  await refused((tx) => { tx.operations[0].call_contract.contract_id = addressFrom('other'); }, /another contract/);
  await refused((tx) => { tx.operations[0].call_contract.entry_point = 1; }, /not a transfer/);
  await refused((tx) => { tx.operations[0].call_contract.args = '!!'; }, /cannot be read|changed/);
  await refused(async (tx) => { tx.operations[0] = await buildPayOperation({ ...t, to: MIA }); }, /another address/);
  await refused(async (tx) => { tx.operations[0] = await buildPayOperation({ ...t, from: MIA }); }, /not from your wallet/);
  await refused(async (tx) => { tx.operations[0] = await buildPayOperation({ ...t, raw: 7n * E8 }); }, /another amount/);
  await refused(async (tx) => { tx.operations[0] = await buildPayOperation({ ...t, id: 'Zz9Zz9Zz9Zz9' }); }, /another memo/);
  await assert.rejects(verifyPayTransaction({ ...good(), header: { ...header, chain_id: MAINNET_CHAIN_ID } }, t, { network: 'test' }), /for mainnet/);
  await assert.rejects(verifyPayTransaction(good(), t, { network: 'mainnet' }), /not for mainnet/);
});

test('payRequest stops when the receiver\'s history is too long to check, unless the person says it is unpaid', async () => {
  const req = await checkRequest({ to: SAM, amount: '6', id: 'AbCdEfGh1234' });
  const history = await Promise.all(Array.from({ length: 30 }, (_, i) => payEntry(i + 1, { memo: 'pay:Someone12345', value: 1n })));
  const fetchFn = async (url, init) => {
    const { params } = JSON.parse(init.body);
    const before = params.seq_num === undefined ? Infinity : Number(params.seq_num);
    const values = [...history].reverse().filter((e) => Number(e.seq_num) <= before).slice(0, params.limit);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ jsonrpc: '2.0', id: 1, result: { values } }) };
  };
  const signer = { getAddress: () => JO, signTransaction: async () => { throw new Error('should not sign'); } };
  const provider = { getChainId: async () => 'test-chain' };
  const base = { provider, nodeUrl: 'http://127.0.0.1:8280', signer, payer: JO, request: req, raw: 6n * E8, network: 'test', readOptions: { fetchFn, maxEntries: 10 } };
  await assert.rejects(payRequest(base), /Only the newest 10 entries .* Nothing was sent/);
  // With the box ticked it goes on (and here stops at the next step, before anything is signed).
  await assert.rejects(payRequest({ ...base, allowUnchecked: true }), (e) => !/Only the newest/.test(e.message));
  await assert.rejects(payRequest({ ...base, due: 5n * E8, readOptions: { fetchFn } }), /another amount is left to pay .* Nothing was sent/);
});

test('withMyPayments: while the history is behind, a payment just sent is counted or waited for, never asked for again', () => {
  const none = { status: 'unpaid', paid: 0n, payments: [], complete: true };
  const some = { status: 'part', paid: 1n * E8, payments: [{ txId: '0xold', arrived: 1n * E8 }], complete: true };
  const raw = 5n * E8;
  const kept = { txId: '0xme', at: 0, blockNumber: 9 };
  assert.deepEqual(withMyPayments(none, raw, []), { result: none, sent: [], counted: null, waiting: null });
  assert.equal(withMyPayments(none, raw, [{ ...kept, arrived: raw }]).result.status, 'paid');
  const fee = withMyPayments(none, raw, [{ ...kept, arrived: 4n * E8 }]);
  assert.deepEqual([fee.result.status, fee.result.paid, fee.waiting], ['part', 4n * E8, null], 'a token that keeps a fee: only the rest is left');
  assert.equal(withMyPayments(some, raw, [{ ...kept, arrived: 4n * E8 }]).result.status, 'paid', 'part paid before, the rest now');
  const two = withMyPayments(none, raw, [{ ...kept, arrived: 4n * E8 }, { txId: '0xme2', at: 0, blockNumber: 10, arrived: E8 / 2n }]);
  assert.equal(two.result.paid, 4n * E8 + E8 / 2n, 'both count');
  for (const seen of [none, some]) {
    assert.ok(withMyPayments(seen, raw, [{ ...kept, arrived: null }], HOLD_MS * 99).waiting, 'in a block, amount unknown: never offered again');
    const lost = { txId: '0xlost', at: 1000 };
    assert.equal(withMyPayments(seen, raw, [lost], 1000 + HOLD_MS - 1).waiting, lost, 'it may still land');
    assert.deepEqual(withMyPayments(seen, raw, [lost], 1000 + HOLD_MS), { result: seen, sent: [], counted: null, waiting: null }, 'it never landed: Pay comes back');
    const both = withMyPayments(seen, raw, [{ ...kept, arrived: E8 }, lost], 1000 + HOLD_MS);
    assert.deepEqual([both.result.paid, both.sent.length], [seen.paid + E8, 1], 'the first payment is not forgotten with the lost one');
  }
  const listed = { ...some, payments: [...some.payments, { txId: '0xme', arrived: 1n }] };
  const seen = withMyPayments(listed, raw, [{ txId: '0xme', at: 0 }]);
  assert.deepEqual([seen.result, seen.counted, seen.waiting], [listed, null, null], 'listed: counted once');
  assert.equal(withMyPayments(some, raw, seen.sent, HOLD_MS * 99).result.paid, 1n * E8 + 1n, 'listed once, then an older answer: still counted');
});

test('rememberSent and recallSent: a reload keeps what was sent for this very request; blocked storage and junk give []', () => {
  const kept = new Map();
  const storage = () => ({ setItem: (k, v) => kept.set(k, v), getItem: (k) => kept.get(k) ?? null, removeItem: (k) => kept.delete(k) });
  const req = { id: 'AbCdEfGh1234', to: SAM, token: KOIN };
  const txId = `0x1220${'ab'.repeat(32)}`;
  const sent = [{ txId, at: 5, blockNumber: 9, arrived: 4n * E8 }, { txId: `0x1220${'cd'.repeat(32)}`, at: 6, blockNumber: undefined, arrived: null }];
  rememberSent(storage, 'mainnet', req, sent);
  assert.deepEqual(recallSent(storage, 'mainnet', req), sent);
  for (const [network, other] of [['local', req], ['mainnet', { ...req, to: MIA }], ['mainnet', { ...req, token: MIA }], ['mainnet', { ...req, id: 'x' }]]) {
    assert.deepEqual(recallSent(storage, network, other), [], 'another request');
  }
  rememberSent(storage, 'mainnet', req, []);
  assert.equal(kept.size, 0);
  const off = () => { throw new Error('storage is blocked'); };
  rememberSent(off, 'mainnet', req, sent);
  assert.deepEqual(recallSent(off, 'mainnet', req), []);
  const recall = (text) => recallSent(() => ({ getItem: () => text }), 'mainnet', req, 100);
  for (const junk of ['{', 'null', '{}', '[null]', '[{"txId":"<b>","at":5}]', `[{"txId":"${txId}"}]`]) assert.deepEqual(recall(junk), [], junk);
  assert.deepEqual(recall(`[{"txId":"${txId}","at":9999,"blockNumber":"<b>","arrived":"-5"}]`), [{ txId, at: 100, blockNumber: undefined, arrived: null }]);
});
