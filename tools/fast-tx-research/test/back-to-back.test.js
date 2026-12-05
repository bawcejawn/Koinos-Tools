import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Provider, Signer, Transaction, utils } from 'koilib';
import { SubmitUnknownError } from '../../koilib-fixes/src/index.js';
import {
  BackToBackSender, BackToBackError, CODES, PENDING_LIMIT, decodeNonce, encodeNonce, errorCode, getNonces,
} from '../src/index.js';

// A made-up chain id (not mainnet's).
const CHAIN_ID = utils.encodeBase64url(new Uint8Array([0x12, 0x20, ...new Array(32).fill(9)]));
const operation = { call_contract: { contract_id: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ', entry_point: 670398154, args: '' } };

// A fake node that behaves like chain v1.5.2 + mempool v1.5.0 as measured on the local chain.
// Nothing here reaches any network. Keys are random, made at run time, memory only.
function fakeNode({ chainNonce = 0n, rc = 10_000_000_000n, rcUsed = 1_449_355n, lagMempool = false, refuse } = {}) {
  const node = { chainNonce, pending: [], sent: [], dryRuns: [], broadcasts: [], reserved: 0n };
  const mempoolNonce = () => {
    const visible = lagMempool ? node.pending.slice(0, -1) : node.pending;
    return visible.length ? visible[visible.length - 1].nonce : null;
  };
  node.provider = {
    async call(method, params) {
      if (method === 'chain.get_account_nonce') return { nonce: encodeNonce(node.chainNonce) };
      if (method === 'mempool.get_pending_nonce') {
        assert.ok(params.payee);
        const n = mempoolNonce();
        return n === null ? {} : { nonce: encodeNonce(n) };
      }
      if (method === 'mempool.get_reserved_account_rc') return node.reserved ? { rc: String(node.reserved) } : {};
      throw new Error(`unexpected call ${method}`);
    },
    async getAccountRc() { return String(rc); },
    async getNextNonce() { return encodeNonce(node.chainNonce + 1n); }, // koilib 10: chain nonce + 1
    async getChainId() { return CHAIN_ID; },
    async sendTransaction(tx, broadcast) {
      const nonce = decodeNonce(tx.header.nonce);
      assert.equal(tx.id, Transaction.computeTransactionId(tx.header), 'id matches the header');
      if (!broadcast) {
        node.dryRuns.push(nonce);
        // A dry run is checked against the chain nonce.
        if (nonce !== node.chainNonce + 1n) throw new Error(JSON.stringify({ error: 'invalid transaction nonce', code: -201 }));
        return { transaction: tx, receipt: { id: tx.id, rc_used: String(rcUsed), reverted: false, logs: [] } };
      }
      node.broadcasts.push({ nonce, rcLimit: tx.header.rc_limit });
      const custom = refuse?.(node, tx);
      if (custom && custom.receipt) return { transaction: tx, receipt: custom.receipt };
      if (custom) throw custom;
      const expected = (node.pending.at(-1)?.nonce ?? node.chainNonce) + 1n;
      if (nonce !== expected) throw new Error(JSON.stringify({ error: 'invalid account nonce', code: -201 }));
      if (node.pending.length >= PENDING_LIMIT) throw new Error(JSON.stringify({ error: 'pending transaction limit exceeded', code: -206 }));
      node.pending.push({ nonce, rcLimit: BigInt(tx.header.rc_limit) });
      node.reserved += BigInt(tx.header.rc_limit);
      node.sent.push({ nonce, rcLimit: tx.header.rc_limit, signatures: tx.signatures.length });
      return { transaction: tx, receipt: { id: tx.id } };
    },
  };
  node.block = () => { node.chainNonce = node.pending.at(-1)?.nonce ?? node.chainNonce; node.pending = []; };
  return node;
}

const newSigner = (provider) => new Signer({ privateKey: randomBytes(32), provider });
const build = async (tx) => { tx.transaction.operations = [operation]; };

test('nonces encode exactly like koilib (value_type uint64, base64url)', async () => {
  const p = new Provider('http://127.0.0.1:1');
  for (const n of [1, 2, 4, 127, 128, 300, 16383, 16384, 2 ** 40]) {
    p.getNonce = async () => n - 1;
    assert.equal(encodeNonce(n), await p.getNextNonce('x'), String(n));
    assert.equal(decodeNonce(encodeNonce(n)), BigInt(n));
  }
  assert.equal(decodeNonce(encodeNonce((1n << 64n) - 1n)), (1n << 64n) - 1n);
  assert.equal(decodeNonce(''), null);
  assert.equal(decodeNonce(undefined), null);
  assert.throws(() => encodeNonce(-1), RangeError);
  assert.throws(() => encodeNonce(1n << 64n), RangeError);
  for (const bad of ['KA', 'CAE', '!!', 'KIA', 'KICAgICAgICAgICAgIA', 'KIAA', 42]) assert.throws(() => decodeNonce(bad), TypeError, String(bad));
});

test('getNonces: the next nonce counts transactions still waiting in the mempool', async () => {
  const node = fakeNode({ chainNonce: 7n });
  assert.deepEqual(await getNonces(node.provider, 'acct'), { chain: 7n, pending: null, next: 8n });
  node.pending.push({ nonce: 8n }, { nonce: 9n });
  assert.deepEqual(await getNonces(node.provider, 'acct'), { chain: 7n, pending: 9n, next: 10n });
});

test('errorCode reads the node code from a koilib error, and nothing else', () => {
  assert.equal(errorCode(new Error('{"error":"x","code":-206}')), -206);
  assert.equal(errorCode(new Error('plain words')), null);
  assert.equal(errorCode(new Error('{"code":"-1"}')), null);
  assert.equal(errorCode(undefined), null);
});

test('the problem: koilib alone gives the second transaction the same nonce', async () => {
  const node = fakeNode();
  const signer = newSigner(node.provider);
  const send = async () => {
    const tx = new Transaction({ signer, provider: node.provider, options: { rcLimit: '2000000' } });
    await build(tx);
    await tx.sign();
    return tx.send();
  };
  await send();
  await assert.rejects(send(), (e) => errorCode(e) === CODES.invalid_nonce);
});

test('sends ten back to back: pending nonces, small limits, dry runs on the chain nonce', async () => {
  const node = fakeNode({ chainNonce: 3n });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  const results = await Promise.all(Array.from({ length: PENDING_LIMIT }, () => sender.send(build)));
  assert.deepEqual(results.map((r) => r.nonce), [4n, 5n, 6n, 7n, 8n, 9n, 10n, 11n, 12n, 13n]);
  assert.deepEqual(node.dryRuns, new Array(PENDING_LIMIT).fill(4n), 'every dry run used chain nonce + 1');
  const limit = 1_449_355n + 144_936n + 50_000n; // used + 10% (rounded up) + 0.0005 Mana
  for (const s of node.sent) {
    assert.equal(s.rcLimit, String(limit));
    assert.notEqual(s.rcLimit, '10000000000', 'never the dry run limit (all the Mana)');
    assert.equal(s.signatures, 1);
  }
  // The 11th is refused by the node; the sender says so in plain words.
  await assert.rejects(sender.send(build), (e) => e instanceof BackToBackError && e.kind === 'pending_limit' && /Nothing was sent/.test(e.message));
  node.block();
  const after = await sender.send(build);
  assert.equal(after.nonce, 14n);
});

test('a mempool that has not caught up yet does not cause a nonce clash', async () => {
  const node = fakeNode({ lagMempool: true });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  const a = await sender.send(build);
  const b = await sender.send(build);
  const c = await sender.send(build);
  assert.deepEqual([a.nonce, b.nonce, c.nonce], [1n, 2n, 3n]);
});

test('another app sending at the same time: refused with nonce_changed, then the next send recovers', async () => {
  const node = fakeNode();
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  await sender.send(build); // nonce 1
  node.pending.push({ nonce: 2n }); // someone else took nonce 2 ...
  const realCall = node.provider.call;
  node.provider.call = async (m, p) => (m === 'mempool.get_pending_nonce' && node.hideOther ? { nonce: encodeNonce(1n) } : realCall(m, p));
  node.hideOther = true; // ... and our node does not show it yet
  await assert.rejects(sender.send(build), (e) => e.kind === 'nonce_changed' && e.nonce === 2n && /Check the account's recent transactions/.test(e.message));
  node.hideOther = false;
  assert.equal((await sender.send(build)).nonce, 3n);
});

test('a send the node did not confirm is never retried, and the next nonce comes from the node', async () => {
  let first = true;
  const node = fakeNode({
    refuse: (n, tx) => {
      if (!first) return null;
      first = false;
      n.pending.push({ nonce: decodeNonce(tx.header.nonce) }); // it did reach the mempool
      return new SubmitUnknownError('no answer', { txId: tx.id });
    },
  });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  await assert.rejects(sender.send(build), SubmitUnknownError);
  assert.deepEqual(node.broadcasts.map((b) => b.nonce), [1n], 'handed to the node exactly once');
  assert.equal((await sender.send(build)).nonce, 2n);
});

test('a given rcLimit skips the dry run, and is refused when the Mana is held', async () => {
  const node = fakeNode({ rc: 5_000_000n });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  const r = await sender.send(build, { rcLimit: '3000000' });
  assert.equal(r.rcLimit, 3_000_000n);
  assert.deepEqual(node.dryRuns, []);
  await assert.rejects(sender.send(build, { rcLimit: '3000000' }), { name: 'ManaError', kind: 'mana_reserved' });
  await assert.rejects(sender.send(build, { rcLimit: '9000000' }), { name: 'ManaError', kind: 'rc_limit_over_mana' });
  await assert.rejects(sender.send(build, { rcLimit: '0' }), TypeError);
  assert.equal(node.sent.length, 1);
});

test('a transaction that depends on a pending one gets a plain hint', async () => {
  const revert = new Error(JSON.stringify({ error: "account 'from' has insufficient balance", code: 1, logs: ["transaction reverted: account 'from' has insufficient balance"] }));
  const node = fakeNode({ refuse: () => revert });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  await assert.rejects(sender.send(build, { rcLimit: '2000000' }), (e) => e.explained?.kind === 'reverted' && /depends on one that is not in a block/.test(e.pendingHint));
});

test('refuses bad input and transactions paid by someone else', async () => {
  const node = fakeNode();
  const signer = newSigner(node.provider);
  assert.throws(() => new BackToBackSender({ signer }), TypeError);
  assert.throws(() => new BackToBackSender({ provider: node.provider }), TypeError);
  const sender = new BackToBackSender({ provider: node.provider, signer });
  assert.throws(() => sender.send(), TypeError);
  await assert.rejects(sender.send(async () => {}), /no operations/);
  const other = newSigner(node.provider).getAddress();
  await assert.rejects(sender.send(async (tx) => { await build(tx); tx.transaction.header = { payer: other }; }), /own signer pays/);
  await assert.rejects(sender.send(async (tx) => { await build(tx); tx.transaction.header = { payee: other }; }), /own signer pays/);
  assert.equal(node.sent.length, 0);
});

test('a signer that changes the header is caught before sending', async () => {
  const node = fakeNode();
  const signer = newSigner(node.provider);
  const real = signer.signTransaction.bind(signer);
  signer.signTransaction = async (tx) => real({ ...tx, header: { ...tx.header, rc_limit: '999999999' } });
  const sender = new BackToBackSender({ provider: node.provider, signer });
  await assert.rejects(sender.send(build, { rcLimit: '2000000' }), /changed the transaction/);
  assert.equal(node.broadcasts.length, 0);
});

for (const [what, change] of [
  ['chain id', (tx) => ({ ...tx, header: { ...tx.header, chain_id: 'EiB' + 'A'.repeat(43) } })],
  ['payee', (tx) => ({ ...tx, header: { ...tx.header, payee: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ' } })],
  ['operations hash', (tx) => ({ ...tx, header: { ...tx.header, operation_merkle_root: 'EiA' + 'B'.repeat(43) } })],
  ['operations', (tx) => ({ ...tx, operations: [...tx.operations, tx.operations[0]] })],
  ['id', (tx) => ({ ...tx, id: '0x1220' + 'ab'.repeat(32) })],
]) {
  test(`a signer that changes the ${what} is caught before sending`, async () => {
    const node = fakeNode();
    const signer = newSigner(node.provider);
    const real = signer.signTransaction.bind(signer);
    signer.signTransaction = async (tx) => change(await real(structuredClone(tx)));
    const sender = new BackToBackSender({ provider: node.provider, signer });
    await assert.rejects(sender.send(build, { rcLimit: '2000000' }), /changed the transaction/);
    assert.equal(node.broadcasts.length, 0);
  });
}

test('a timeout reported as an rpc_error receipt is unknown, not success', async () => {
  let first = true;
  const node = fakeNode({ refuse: () => (first ? ((first = false), { receipt: { rpc_error: { message: 'rpc failed, context deadline exceeded' } } }) : null) });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  await assert.rejects(sender.send(build, { rcLimit: '2000000' }), (e) => e instanceof SubmitUnknownError && /deadline/.test(e.message) && Boolean(e.txId));
  assert.equal(sender.lastSent, null);
  assert.equal((await sender.send(build, { rcLimit: '2000000' })).nonce, 1n, 'next nonce comes from the node');
});

test('a network failure on submit (plain Provider) is unknown, not refused', async () => {
  const node = fakeNode({ refuse: () => new Error('fetch failed') });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  await assert.rejects(sender.send(build, { rcLimit: '2000000' }), (e) => e instanceof SubmitUnknownError && e.cause?.message === 'fetch failed');
  assert.equal(node.broadcasts.length, 1);
});

test('a transaction the node accepted but that already reverts is flagged', async () => {
  const node = fakeNode({ refuse: () => ({ receipt: { reverted: true, logs: ['insufficient balance'] } }) });
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  const r = await sender.send(build, { rcLimit: '2000000' });
  assert.equal(r.reverted, true);
  assert.equal(sender.lastSent, 1n);
});

test('the queue keeps going after build() throws', async () => {
  const node = fakeNode();
  const sender = new BackToBackSender({ provider: node.provider, signer: newSigner(node.provider) });
  const bad = sender.send(async () => { throw new Error('bad build'); });
  const good = sender.send(build, { rcLimit: '2000000' });
  await assert.rejects(bad, /bad build/);
  assert.equal((await good).nonce, 1n);
  assert.equal((await good).reverted, false);
});
