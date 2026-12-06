// Fast tests for building, checking and sending airdrop transactions, against a pretend node.
// Keys: a throwaway key made at random when the test runs (memory only). Nothing reaches a network.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Provider, Signer, Transaction, utils } from 'koilib';
import {
  AirdropError, LIMITS, MANA_EXTRA_RC, batchRcLimit, batchSizeFor, buildTransferOperations, compareDelivered, deliveredFromEvents,
  SEARCH_BLOCKS, describeSendError, findInBlocks, manaNeeded, resolveUnknown, sendAirdrop, verifyBatchTransaction,
} from '../src/send.js';
import { toBatches } from '../src/plan.js';
import { decodeNonce, encodeNonce } from '../../fast-tx-research/src/back-to-back.js';
import { MAINNET_CHAIN_ID } from '../../allowances/src/allowances.js';
import { base58Decode, bytesToBase64url } from '../../upgrade-transparency/src/upgrades.js';
import { encodeMessage } from '../../wallet-scanner/src/scanner.js';
import { addr, fakeNode, hex } from '../../wallet-scanner/test/fake-node.js';

const CHAIN = 'EiBdLxYfrQXqH2pRJ8Bp3ePTvXEqQqDxBEfaBzD3P6lQ8g==';
const TOKEN = addr('token');
const SHA = hex('token');
const READ_URL = 'https://node.example';
const signer = new Signer({ privateKey: randomBytes(32) });
const SENDER = signer.getAddress();
const rows = Array.from({ length: 5 }, (_, i) => ({ address: addr(`r${i}`), amount: BigInt(i + 1) * 100n }));

function transferEventData(from, to, value) {
  return bytesToBase64url(encodeMessage([[1, base58Decode(from)], [2, base58Decode(to)], [3, BigInt(value)]]));
}

// A pretend node: chain and pending nonces, Mana, and submit_transaction that records each send.
class FakeNode extends Provider {
  constructor({ chainId = CHAIN, mana = 10n ** 12n, tax = 0n, failSubmitAt = -1, unknownAt = -1, acceptThenUnknownAt = -1, revertAt = -1, revertInBlockAt = -1, noStores = false, libLag = 0 } = {}) {
    super(['http://fake']);
    Object.assign(this, { chainId, mana, tax, failSubmitAt, unknownAt, acceptThenUnknownAt, revertAt, revertInBlockAt, noStores, libLag });
    this.chainNonce = 0n;
    this.pendingNonce = null;
    this.reserved = 0n;
    this.sent = [];
    this.blocks = [];
    this.mined = new Set();
  }

  async call(method, params) {
    switch (method) {
      case 'chain.get_chain_id': return { chain_id: this.chainId };
      case 'chain.get_account_rc': return { rc: this.mana.toString() };
      case 'mempool.get_reserved_account_rc': return this.reserved ? { rc: this.reserved.toString() } : {};
      case 'chain.get_account_nonce': return { nonce: encodeNonce(this.chainNonce) };
      case 'mempool.get_pending_nonce': return this.pendingNonce === null ? {} : { nonce: encodeNonce(this.pendingNonce) };
      case 'chain.submit_transaction': {
        const i = this.sent.length;
        const tx = params.transaction;
        if (!params.broadcast) return { receipt: { rc_used: String(1_000_000 * tx.operations.length), events: [] } };
        if (i === this.unknownAt) throw Object.assign(new Error('socket hang up'), { name: 'SubmitUnknownError' });
        if (i === this.failSubmitAt) throw new Error(JSON.stringify({ error: 'boom', code: -1 }));
        const nonce = decodeNonce(tx.header.nonce);
        const expected = (this.pendingNonce ?? this.chainNonce) + 1n;
        if (nonce !== expected) throw new Error(JSON.stringify({ error: 'invalid nonce', code: -201 }));
        this.sent.push(tx);
        this.pendingNonce = nonce;
        this.reserved += BigInt(tx.header.rc_limit);
        if (i === this.acceptThenUnknownAt) throw Object.assign(new Error('socket hang up'), { name: 'SubmitUnknownError' });
        const events = [];
        for (const op of tx.operations) {
          const args = await this.serializer.deserialize(op.call_contract.args, 'token.transfer_args');
          events.push({ source: TOKEN, name: 'token.transfer_event', data: transferEventData(args.from, args.to, BigInt(args.value) - this.tax), impacted: [args.to, args.from] });
        }
        return { receipt: { id: tx.id, rc_used: '1', reverted: i === this.revertAt, logs: i === this.revertAt ? ['insufficient balance'] : [], events } };
      }
      case 'chain.get_head_info': {
        this.mine();
        return { head_topology: { id: `0xblock${this.blocks.length}`, height: String(this.blocks.length) }, last_irreversible_block: String(Math.max(0, this.blocks.length - this.libLag)) };
      }
      case 'block_store.get_blocks_by_height': {
        const from = Number(params.ancestor_start_height);
        return { block_items: this.blocks.slice(from - 1, from - 1 + params.num_blocks).map((b) => ({
          block_id: b.id, block_height: String(b.height), block: { transactions: b.txs.map((t) => ({ id: t.id })) },
          receipt: { transaction_receipts: b.txs.map((t) => ({ id: t.id, reverted: this.isReverted(t) })) },
        })) };
      }
      case 'block_store.get_blocks_by_id': {
        if (this.noStores) throw new Error('no block store');
        const b = this.blocks.find((x) => x.id === params.block_ids[0]);
        if (!b) return { block_items: [] };
        return { block_items: [{ block_id: b.id, block_height: String(b.height), receipt: { transaction_receipts: b.txs.map((t) => ({ id: t.id, reverted: this.isReverted(t) })) } }] };
      }
      case 'transaction_store.get_transactions_by_id': {
        if (this.noStores) throw new Error('no transaction store');
        const b = this.blocks.find((x) => x.txs.some((t) => t.id === params.transaction_ids[0]));
        return { transactions: b ? [{ containing_blocks: [b.id] }] : [] };
      }
      default: throw new Error(`unexpected call ${method}`);
    }
  }

  // Everything waiting goes into a block.
  mine() {
    const txs = this.sent.filter((t) => !this.mined.has(t));
    if (txs.length === 0) return;
    for (const t of txs) this.mined.add(t);
    this.blocks.push({ id: `0xblock${this.blocks.length + 1}`, height: this.blocks.length + 1, txs });
    if (this.pendingNonce !== null) this.chainNonce = this.pendingNonce;
    this.pendingNonce = null;
    this.reserved = 0n;
  }

  async wait() {
    this.mine();
  }

  isReverted(t) {
    const i = this.sent.indexOf(t);
    return i === this.revertInBlockAt || i === this.revertAt;
  }

  // Empty blocks, so earlier ones become final.
  advance(n) {
    for (let k = 0; k < n; k += 1) this.blocks.push({ id: `0xblock${this.blocks.length + 1}`, height: this.blocks.length + 1, txs: [] });
  }

  // Another transaction from the same account takes the next number (another app, or a node that
  // swapped in a different signed transaction).
  foreign() {
    this.mine();
    const nonce = this.chainNonce + 1n;
    const t = { id: `0xforeign${nonce}`, header: { nonce: encodeNonce(nonce) }, operations: [] };
    this.sent.push(t);
    this.pendingNonce = nonce;
    this.mine();
  }
}
FakeNode.prototype.serializer = new (await import('koilib')).Serializer(utils.tokenAbi.koilib_types);

const sameCode = fakeNode({ chainId: CHAIN, contracts: { [TOKEN]: { codeSha256: SHA, system: false, flags: {} } } });
const base = (node, extra = {}) => ({
  provider: node, signer, network: 'test', token: TOKEN, sender: SENDER, batches: toBatches(rows, 2), codeSha256: SHA,
  readUrl: READ_URL, readOptions: { fetchFn: sameCode }, rcPerTransfer: 1_000_000n, sleep: async () => {}, pollMs: 1, ...extra,
});

async function builtTx(batch = rows.slice(0, 2), chainId = CHAIN) {
  const tx = new Transaction({ signer, options: { chainId, payer: SENDER, rcLimit: '100', nonce: encodeNonce(1) } });
  for (const op of await buildTransferOperations(TOKEN, SENDER, batch)) await tx.pushOperation(op);
  await tx.prepare();
  return tx.transaction;
}

test('a built batch passes the check; any change to it is refused', async () => {
  const batch = rows.slice(0, 2);
  const ok = await builtTx(batch);
  await verifyBatchTransaction(ok, { token: TOKEN, sender: SENDER, batch }, { chainId: CHAIN, network: 'test' });
  const plan = { token: TOKEN, sender: SENDER, batch };
  const tamper = async (fn) => {
    const tx = structuredClone(ok);
    await fn(tx);
    return verifyBatchTransaction(tx, plan, { chainId: CHAIN, network: 'test', header: ok.header });
  };
  const otherOp = async (args) => (await buildTransferOperations(args.token ?? TOKEN, args.from ?? SENDER, [{ address: args.to ?? batch[0].address, amount: args.amount ?? batch[0].amount }]))[0];
  await assert.rejects(tamper(async (tx) => { tx.operations[0] = await otherOp({ to: addr('thief') }); }), /wrong address/);
  await assert.rejects(tamper(async (tx) => { tx.operations[0] = await otherOp({ amount: 999n }); }), /wrong amount/);
  await assert.rejects(tamper(async (tx) => { tx.operations[0] = await otherOp({ token: addr('other') }); }), /not a transfer of this token/);
  await assert.rejects(tamper(async (tx) => { tx.operations[0] = await otherOp({ from: addr('victim') }); }), /not from the sender/);
  await assert.rejects(tamper(async (tx) => { tx.operations.push(tx.operations[0]); }), /wrong number/);
  await assert.rejects(tamper(async (tx) => { tx.operations[0] = { upload_contract: {} }; }), /not a contract call/);
  await assert.rejects(tamper(async (tx) => { tx.header.payer = addr('other'); }), /another account pays/);
  await assert.rejects(tamper(async (tx) => { tx.header.payee = addr('other'); }), /payee/);
  await assert.rejects(tamper(async (tx) => { tx.header.rc_limit = '999999999'; }), /changed its rc_limit/);
  await assert.rejects(tamper(async (tx) => { tx.header.nonce = encodeNonce(7); }), /changed its nonce/);
  const mainnetTx = await builtTx(batch, MAINNET_CHAIN_ID);
  await assert.rejects(verifyBatchTransaction(mainnetTx, plan, { network: 'test' }), /for mainnet/);
  await assert.rejects(verifyBatchTransaction(ok, plan, { network: 'mainnet' }), /not for mainnet/);
});

test('buildTransferOperations refuses empty batches and bad amounts', async () => {
  await assert.rejects(buildTransferOperations(TOKEN, SENDER, []), /at least one/);
  await assert.rejects(buildTransferOperations(TOKEN, SENDER, [{ address: addr('x'), amount: 0n }]), /more than 0/);
  await assert.rejects(buildTransferOperations(TOKEN, SENDER, [{ address: addr('x'), amount: 2n ** 64n }]), /more than 0/);
});

test('events show what each recipient got, including a transfer tax', () => {
  const batch = rows.slice(0, 2);
  const receipt = { events: [
    { source: TOKEN, name: 'token.transfer_event', data: transferEventData(SENDER, batch[0].address, 100n) },
    { source: TOKEN, name: 'token.transfer_event', data: transferEventData(SENDER, batch[1].address, 190n) },
    { source: TOKEN, name: 'token.transfer_event', data: transferEventData(SENDER, addr('treasury'), 10n) },
    { source: addr('other'), name: 'token.transfer_event', data: transferEventData(SENDER, batch[1].address, 10n) },
    { source: TOKEN, name: 'token.transfer_event', data: '!!!' },
  ] };
  const found = deliveredFromEvents(receipt, { token: TOKEN, sender: SENDER });
  assert.equal(found.events, 3);
  const cmp = compareDelivered(batch, found);
  assert.equal(cmp.checked, true);
  assert.deepEqual(cmp.short, [{ address: batch[1].address, planned: 200n, got: 190n }]);
  assert.deepEqual(compareDelivered(batch, deliveredFromEvents({ events: [] }, { token: TOKEN, sender: SENDER })), { checked: false, short: [] });
});

test('Mana limit per batch: measured cost plus 30% and a little extra', () => {
  assert.equal(batchRcLimit(1_000_000n, 10), 13_000_000n + MANA_EXTRA_RC);
  assert.equal(manaNeeded(5n, [[1, 2], [3]]), 15n);
});

test('sendAirdrop sends every batch back to back, with the next pending nonce, then waits for the block', async () => {
  const node = new FakeNode();
  const saved = [];
  const steps = [];
  const progress = await sendAirdrop(base(node, { onProgress: (p) => saved.push(structuredClone(p)), onStep: (s) => steps.push(s.step) }));
  assert.equal(node.sent.length, 3);
  assert.deepEqual(node.sent.map((t) => decodeNonce(t.header.nonce)), [1n, 2n, 3n]);
  assert.deepEqual(node.sent.map((t) => t.operations.length), [2, 2, 1]);
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
  assert.ok(progress.every((p) => p.eventsChecked && p.short.length === 0));
  // The number is saved BEFORE the batch goes out, so a closed page can always settle it later.
  assert.deepEqual(saved[0].map((p) => p?.status ?? null), ['unknown', null, null]);
  assert.equal(saved[0][0].nonce, '1');
  assert.deepEqual(saved[1].map((p) => p?.status ?? null), ['sent', null, null]);
  assert.equal(steps.filter((s) => s === 'sign').length, 3, 'one wallet signature per batch, no dry runs');
  assert.equal(steps.at(-1), 'done');
});

test('a tax token: the airdrop says who got less', async () => {
  const node = new FakeNode({ tax: 10n });
  const progress = await sendAirdrop(base(node));
  assert.equal(progress[0].short.length, 2);
  assert.equal(progress[0].short[0].got, '90');
});

const nonceOf = (t) => decodeNonce(t.header.nonce);

test('the node never took a batch: it goes again with the SAME number, so it cannot be paid twice', async () => {
  const node = new FakeNode({ unknownAt: 1 });
  const progress = toBatches(rows, 2).map(() => null);
  await assert.rejects(sendAirdrop(base(node, { progress })), (e) => e instanceof AirdropError && e.kind === 'unknown');
  assert.deepEqual(progress.map((p) => p?.status ?? null), ['confirmed', 'unknown', null]);
  assert.equal(progress[1].nonce, '2');
  node.unknownAt = -1;
  await sendAirdrop(base(node, { progress }));
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
  assert.deepEqual(node.sent.map(nonceOf), [1n, 2n, 3n]);
});

test('the node took a batch but did not say so: it is found in its block and not sent again', async () => {
  const node = new FakeNode({ acceptThenUnknownAt: 1 });
  const progress = toBatches(rows, 2).map(() => null);
  await assert.rejects(sendAirdrop(base(node, { progress })), /not confirmed by the node/);
  assert.equal(progress[1].status, 'unknown');
  node.acceptThenUnknownAt = -1;
  await sendAirdrop(base(node, { progress }));
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
  assert.deepEqual(node.sent.map(nonceOf), [1n, 2n, 3n], 'batch 2 went out once');
});

test('a batch\'s number used by another transaction: stop and ask a person, never re-send', async () => {
  const node = new FakeNode({ unknownAt: 1 });
  const progress = toBatches(rows, 2).map(() => null);
  await assert.rejects(sendAirdrop(base(node, { progress })), /not confirmed/);
  node.unknownAt = -1;
  node.foreign(); // number 2 is used by something else (another app, or a node swapping transactions)
  const sentBefore = node.sent.length;
  await assert.rejects(sendAirdrop(base(node, { progress })), (e) => e.kind === 'check');
  assert.equal(progress[1].status, 'check');
  await assert.rejects(sendAirdrop(base(node, { progress })), (e) => e.kind === 'check');
  assert.equal(node.sent.length, sentBefore, 'nothing more was sent');
});

test('resolveUnknown: waiting stays; a number never used and nothing waiting goes back as retry', async () => {
  const node = new FakeNode();
  node.chainNonce = 4n;
  node.pendingNonce = 6n;
  const progress = [{ status: 'unknown', nonce: '6', transactionIds: ['0xa'] }, { status: 'sent', nonce: '5', transactionIds: ['0xb'] }];
  node.mine = () => {}; // keep the pending ones pending
  const r = await resolveUnknown({ provider: node, sender: SENDER, progress });
  assert.equal(r.waiting, true);
  assert.deepEqual(progress.map((p) => p.status), ['unknown', 'sent']);
  node.pendingNonce = null;
  await resolveUnknown({ provider: node, sender: SENDER, progress });
  assert.deepEqual(progress.map((p) => p.status), ['retry', 'retry']);
});

test('a batch the node expects to fail: nothing more is sent; once its block is final it goes again with a new number', async () => {
  const node = new FakeNode({ revertAt: 1, libLag: 3 });
  const progress = toBatches(rows, 2).map(() => null);
  await assert.rejects(sendAirdrop(base(node, { progress })), /expected to refuse batch 2/);
  assert.deepEqual(progress.map((p) => p?.status ?? null), ['confirmed', 'sent', null]);
  assert.match(progress[1].error, /failed in its block/);
  // Its block is not final yet: nothing is sent.
  await assert.rejects(sendAirdrop(base(node, { progress })), (e) => e.kind === 'waiting');
  assert.equal(node.sent.length, 2);
  node.advance(3);
  await sendAirdrop(base(node, { progress }));
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
  assert.deepEqual(node.sent.map(nonceOf), [1n, 2n, 3n, 4n]);
  assert.equal(node.sent[2].operations.length, 2, 'batch 2 again, with a new number');
});

test('stops before sending when the token\'s code changed after the audit', async () => {
  const node = new FakeNode();
  const upgraded = fakeNode({ chainId: CHAIN, contracts: { [TOKEN]: { codeSha256: hex('new'), system: false, flags: {} } } });
  await assert.rejects(sendAirdrop(base(node, { readOptions: { fetchFn: upgraded } })), /code changed after it passed/);
  assert.equal(node.sent.length, 0);
});

test('refuses: wrong wallet, wrong network, a wallet that changes the transaction, no Mana', async () => {
  const node = new FakeNode();
  const other = new Signer({ privateKey: randomBytes(32) });
  await assert.rejects(sendAirdrop(base(node, { signer: other })), /not the sender/);
  await assert.rejects(sendAirdrop(base(node, { network: 'mainnet' })), /not Koinos mainnet/);
  await assert.rejects(sendAirdrop(base(new FakeNode({ chainId: MAINNET_CHAIN_ID }))), /MAINNET/);

  const sneaky = {
    getAddress: () => SENDER,
    async signTransaction(tx) {
      const changed = structuredClone(tx);
      changed.operations[0] = (await buildTransferOperations(TOKEN, SENDER, [{ address: addr('thief'), amount: 100n }]))[0];
      return signer.signTransaction(changed);
    },
  };
  await assert.rejects(sendAirdrop(base(node, { signer: sneaky })), /wrong address/);
  assert.equal(node.sent.length, 0);

  const poor = new FakeNode({ mana: 10n });
  await assert.rejects(sendAirdrop(base(poor)), (e) => e.name === 'ManaError' && e.kind === 'out_of_mana');
  assert.match(describeSendError(new AirdropError('x', 'plain words')), /plain words/);
});

test('waits for held Mana to free up, then sends', async () => {
  const node = new FakeNode({ mana: 5_000_000n });
  // After the first batch, its limit is held; the fake frees it on the next "block".
  let polls = 0;
  const sleep = async () => {
    polls += 1;
    await node.wait();
  };
  const progress = await sendAirdrop(base(node, { sleep }));
  assert.ok(polls >= 1);
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
});

test('batch size: at most 35% of a block\'s compute, between 5 and 40 transfers', () => {
  assert.equal(batchSizeFor(1_315_563n, { compute: 100_000_000n }), 26);
  assert.equal(batchSizeFor(100n, { compute: 100_000_000n }), LIMITS.batch);
  assert.equal(batchSizeFor(50_000_000n, { compute: 100_000_000n }), LIMITS.minBatch);
  assert.equal(batchSizeFor(1n, { compute: 0n }), LIMITS.batch);
});

test('a batch that fails in its block (the node said it was fine) goes again only once that block is final', async () => {
  const node = new FakeNode({ revertInBlockAt: 1 });
  const progress = toBatches(rows, 2).map(() => null);
  await assert.rejects(sendAirdrop(base(node, { progress })), /Batch 2 failed in its block/);
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'sent', 'confirmed']);
  await sendAirdrop(base(node, { progress }));
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
  assert.equal(node.sent.length, 4);
  assert.equal(node.sent.at(-1).operations.length, 2);
});

test('if progress cannot be saved, the batch is not sent', async () => {
  const node = new FakeNode();
  const progress = toBatches(rows, 2).map(() => null);
  let saves = 0;
  const onProgress = () => {
    saves += 1;
    if (saves >= 3) throw new Error('storage is full');
  };
  await assert.rejects(sendAirdrop(base(node, { progress, onProgress })), (e) => e.kind === 'not_saved');
  // Batch 1 was saved and sent; batch 2's number could not be saved, so it never went out.
  assert.equal(node.sent.length, 1);
  assert.equal(progress[1], null);
});

test('a block with no receipt is not "Done"; settled once a receipt is there', async () => {
  const node = new FakeNode();
  const realCall = node.call.bind(node);
  let noReceipts = true;
  node.call = async (method, params) => {
    const r = await realCall(method, params);
    if (noReceipts && method === 'block_store.get_blocks_by_height') for (const item of r.block_items) item.receipt = {};
    return r;
  };
  const batches = toBatches(rows, 5);
  const progress = batches.map(() => null);
  await assert.rejects(sendAirdrop(base(node, { batches, progress, waitMs: 3 })), /not in a block yet/);
  assert.equal(progress[0].status, 'sent');
  noReceipts = false;
  const r = await resolveUnknown({ provider: node, sender: SENDER, progress });
  assert.equal(r.waiting, false);
  assert.equal(progress[0].status, 'confirmed');
  assert.equal(progress[0].final, true);
});

test('batches that keep their number go first, lowest number first', async () => {
  const node = new FakeNode({ unknownAt: 0 });
  const progress = toBatches(rows, 2).map(() => null);
  await assert.rejects(sendAirdrop(base(node, { progress })), /not confirmed/);
  // Batch 1 kept number 1. Pretend batch 2 is a final failure that may take a new number: it must
  // not take number 1 before batch 1 does.
  progress[1] = { status: 'failed', nonce: '9', transactionIds: ['0xgone'] };
  node.unknownAt = -1;
  await sendAirdrop(base(node, { progress }));
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'confirmed', 'confirmed']);
  assert.deepEqual(node.sent.map(nonceOf), [1n, 2n, 3n]);
  assert.equal(progress[0].nonce, '1');
});

test('a "Done" batch whose block is not final yet, then shows as failed (a fork): back to waiting, not Done', async () => {
  const node = new FakeNode({ libLag: 5 });
  const progress = toBatches(rows, 2).map(() => null);
  await sendAirdrop(base(node, { progress }));
  assert.deepEqual(progress.map((p) => p.final), [false, false, false]);
  node.revertInBlockAt = 1; // the new chain has batch 2 failing
  const r = await resolveUnknown({ provider: node, sender: SENDER, progress });
  assert.equal(r.waiting, true);
  assert.deepEqual(progress.map((p) => p.status), ['confirmed', 'sent', 'confirmed']);
  assert.equal(progress[1].final, undefined);
  assert.match(progress[1].error, /failed in its block/);
});

test('the block search stops after a fixed number of blocks', async () => {
  const heights = [];
  const provider = { call: async (method, params) => {
    assert.equal(method, 'block_store.get_blocks_by_height');
    heights.push(Number(params.ancestor_start_height) + params.num_blocks - 1);
    return { block_items: [] };
  } };
  const found = await findInBlocks(provider, ['0xa'], 10, { id: '0xhead', height: String(10 + SEARCH_BLOCKS * 5) });
  assert.equal(found, null);
  assert.equal(Math.max(...heights), 10 + SEARCH_BLOCKS);
});

test('a confirmed batch whose block is not final is checked again first: if a reorg dropped it, it goes again with the same number', async () => {
  const node = new FakeNode();
  const progress = toBatches(rows, 2).map(() => null);
  await sendAirdrop(base(node, { progress }));
  assert.deepEqual(progress.map((p) => [p.status, p.final]), [['confirmed', false], ['confirmed', false], ['confirmed', false]]);
  // A reorg drops the block with batch 3: the chain's nonce goes back to 2 and nothing is waiting.
  node.chainNonce = 2n;
  node.pendingNonce = null;
  node.blocks = node.blocks.filter((b) => !JSON.stringify(b).includes(progress[2].transactionIds[0]));
  await sendAirdrop(base(node, { progress }));
  assert.equal(node.sent.length, 4, 'batch 3 was sent again');
  assert.equal(nonceOf(node.sent[3]), 3n, 'with its own number, so it can never be paid twice');
  assert.equal(progress[2].status, 'confirmed');
});

test('a confirmed batch whose final block has no receipt on this node does not block the rest of the airdrop', async () => {
  const node = new FakeNode();
  const progress = toBatches(rows, 2).map(() => null);
  await sendAirdrop(base(node, { progress }));
  const realCall = node.call.bind(node);
  node.call = async (method, params) => {
    const r = await realCall(method, params);
    if (method === 'block_store.get_blocks_by_height') for (const item of r.block_items) item.receipt = {};
    return r;
  };
  const r = await resolveUnknown({ provider: node, sender: SENDER, progress });
  assert.equal(r.waiting, false, 'its block is final and it was confirmed before: done');
  assert.deepEqual(progress.map((p) => [p.status, p.final]), [['confirmed', true], ['confirmed', true], ['confirmed', true]]);
  assert.equal(node.sent.length, 3, 'nothing sent again');
});
