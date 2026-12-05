import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { Signer, Transaction, utils } from 'koilib';
import { getMana, estimateMana, sendWithManaEstimate, suggestRcLimit, formatMana, ManaError } from '../src/index.js';

// A made-up chain id (not mainnet's).
const CHAIN_ID = utils.encodeBase64url(new Uint8Array([0x12, 0x20, ...new Array(32).fill(7)]));

// A fake node. Nothing here reaches any network. Keys are random, made at run time, memory only.
function fakeProvider({ rc = '10000000000', reserved, rcUsed = '352385', dryRunError, reverted = false, rpcError } = {}) {
  const sent = [];
  return {
    sent,
    async getAccountRc() { return rc; },
    async getNextNonce() { return 'KAE='; },
    async getChainId() { return CHAIN_ID; },
    async call(method, params) {
      assert.equal(method, 'mempool.get_reserved_account_rc');
      assert.ok(params.account);
      return reserved === undefined ? {} : { rc: reserved };
    },
    async sendTransaction(transaction, broadcast) {
      sent.push({ broadcast, rcLimit: transaction.header.rc_limit, signatures: [...transaction.signatures], id: transaction.id });
      if (!broadcast && dryRunError) throw new Error(dryRunError);
      return {
        receipt: {
          id: transaction.id, rc_used: rcUsed, rc_limit: String(transaction.header.rc_limit), reverted, logs: reverted ? ['bad args'] : [],
          ...(!broadcast && rpcError && { rpc_error: rpcError }),
        },
        transaction,
      };
    },
  };
}

const operation = { call_contract: { contract_id: '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ', entry_point: 670398154, args: '' } };

function newTx(provider, options) {
  const signer = new Signer({ privateKey: randomBytes(32), provider });
  return new Transaction({ signer, provider, options, transaction: { operations: [operation] } });
}

test('suggestRcLimit adds 10% (rounded up) plus a fixed extra', () => {
  assert.equal(suggestRcLimit(352385n), 352385n + 35239n + 50000n);
  assert.equal(suggestRcLimit('1000', { marginPercent: 0, extraRc: 0 }), 1000n);
  assert.equal(suggestRcLimit(1001, { marginPercent: 50, extraRc: 1 }), 1001n + 501n + 1n);
  assert.equal(suggestRcLimit(0n), 50000n);
  for (const bad of [-1, 1.5, 'abc', '1e5', null]) assert.throws(() => suggestRcLimit(bad), TypeError, String(bad));
  for (const bad of [-1, 1.5, 1001, '10']) assert.throws(() => suggestRcLimit(1n, { marginPercent: bad }), /marginPercent/);
  assert.throws(() => suggestRcLimit(1n, { extraRc: -5 }), /extraRc/);
});

test('formatMana shows rc as Mana with 8 decimals', () => {
  assert.equal(formatMana(100000000n), '1');
  assert.equal(formatMana('352385'), '0.00352385');
  assert.equal(formatMana(0), '0');
  assert.throws(() => formatMana(-1), TypeError);
});

test('getMana subtracts what the mempool holds', async () => {
  assert.deepEqual(await getMana(fakeProvider(), 'addr'), { mana: 10000000000n, reserved: 0n, available: 10000000000n });
  assert.deepEqual(await getMana(fakeProvider({ reserved: '4000000000' }), 'addr'), { mana: 10000000000n, reserved: 4000000000n, available: 6000000000n });
  // more held than the account has now (it spent some): nothing is available, not a negative number
  assert.deepEqual(await getMana(fakeProvider({ rc: '100', reserved: '500' }), 'addr'), { mana: 100n, reserved: 500n, available: 0n });
});

test('estimateMana dry-runs with the whole Mana, then sets a small limit and leaves the transaction unsigned', async () => {
  const provider = fakeProvider();
  const tx = newTx(provider);
  const estimate = await estimateMana(tx);
  assert.equal(provider.sent.length, 1);
  assert.equal(provider.sent[0].broadcast, false);
  assert.equal(provider.sent[0].rcLimit, '10000000000');
  assert.equal(provider.sent[0].signatures.length, 1);
  assert.equal(estimate.rcUsed, 352385n);
  assert.equal(estimate.rcLimit, 437624n);
  assert.equal(estimate.tight, false);
  assert.equal(tx.transaction.header.rc_limit, '437624');
  assert.deepEqual(tx.transaction.signatures, []);
  assert.equal(tx.transaction.id, Transaction.computeTransactionId(tx.transaction.header));
  assert.notEqual(tx.transaction.id, provider.sent[0].id);
});

test('sendWithManaEstimate signs twice and broadcasts once, with the small limit', async () => {
  const provider = fakeProvider();
  const tx = newTx(provider);
  const { receipt, estimate } = await sendWithManaEstimate(tx, { marginPercent: 20, extraRc: 0 });
  assert.deepEqual(provider.sent.map((s) => s.broadcast), [false, true]);
  assert.equal(provider.sent[1].rcLimit, String(352385n + 70477n));
  assert.equal(provider.sent[1].signatures.length, 1);
  assert.equal(receipt.rc_limit, provider.sent[1].rcLimit);
  assert.equal(estimate.rcLimit, 422862n);
});

test('works on a transaction that was already prepared', async () => {
  const provider = fakeProvider();
  const tx = newTx(provider, { rcLimit: '999' });
  await tx.prepare();
  assert.equal(tx.transaction.header.rc_limit, '999');
  await estimateMana(tx);
  assert.equal(provider.sent[0].rcLimit, '10000000000');
  assert.equal(tx.transaction.header.rc_limit, '437624');
});

test('the limit is cut to the Mana that is free now, and flagged tight', async () => {
  const provider = fakeProvider({ rc: '1000000', reserved: '580000' });
  const estimate = await estimateMana(newTx(provider));
  assert.equal(estimate.available, 420000n);
  assert.equal(estimate.rcLimit, 420000n);
  assert.equal(estimate.tight, true);
});

test('it never cuts the room above the dry run below extraRc', async () => {
  // 352,385 used + 50,000 room = 402,385 needed; only 400,000 free because the mempool holds some
  await assert.rejects(estimateMana(newTx(fakeProvider({ rc: '1000000', reserved: '600000' }))), { name: 'ManaError', kind: 'mana_reserved' });
  // nothing held, but the account itself has too little
  await assert.rejects(estimateMana(newTx(fakeProvider({ rc: '400000' }))), { name: 'ManaError', kind: 'out_of_mana' });
  // with less room asked for, the same Mana is enough
  const estimate = await estimateMana(newTx(fakeProvider({ rc: '1000000', reserved: '600000' })), { extraRc: 1000n });
  assert.equal(estimate.rcLimit, 352385n + 35239n + 1000n);
});

test('a dry run with no usable Mana figure is refused, never turned into a tiny limit', async () => {
  const cases = [
    [{ rpcError: { message: 'rpc failed, context deadline exceeded' }, rcUsed: '' }, /did not finish: rpc failed/],
    [{ rcUsed: '' }, /no Mana figure/],
    [{ rcUsed: null }, /no Mana figure/],
    [{ rcUsed: '0' }, /0 Mana used/],
  ];
  for (const [opts, message] of cases) {
    const provider = fakeProvider(opts);
    const tx = newTx(provider);
    await assert.rejects(estimateMana(tx), message);
    assert.deepEqual(tx.transaction.signatures, []);
    assert.ok(provider.sent.every((s) => s.broadcast === false));
  }
});

test('a transaction that is already signed is refused', async () => {
  const provider = fakeProvider();
  const tx = newTx(provider);
  await tx.prepare();
  await tx.sign();
  await assert.rejects(estimateMana(tx), /already signed/);
  assert.equal(provider.sent.length, 0);
});

test('a wallet signer that returns a copy: the dry run still goes only to the node, with broadcast false', async () => {
  const provider = fakeProvider();
  const inner = new Signer({ privateKey: randomBytes(32), provider });
  let walletSends = 0;
  // Like a browser wallet: signs a copy, leaves the original alone, and has its own send path.
  const wallet = {
    provider,
    getAddress: () => inner.getAddress(),
    signTransaction: async (tx) => inner.signTransaction(structuredClone(tx)),
    sendTransaction: async () => { walletSends++; throw new Error('wallet send path must not be used'); },
  };
  const tx = new Transaction({ signer: wallet, provider, transaction: { operations: [operation] } });
  const { estimate } = await sendWithManaEstimate(tx);
  assert.equal(walletSends, 0);
  assert.deepEqual(provider.sent.map((s) => [s.broadcast, s.rcLimit]), [[false, '10000000000'], [true, String(estimate.rcLimit)]]);
  assert.equal(provider.sent[1].signatures.length, 1);
});

test('a signer that does not sign is refused', async () => {
  const provider = fakeProvider();
  const signer = { provider, getAddress: () => '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ', signTransaction: async (tx) => ({ ...tx, signatures: [] }) };
  const tx = new Transaction({ signer, provider, transaction: { operations: [operation] } });
  await assert.rejects(estimateMana(tx), /did not sign the dry run/);
  assert.equal(provider.sent.length, 0);
});

test('when the mempool holds too much, it says so and sends nothing', async () => {
  const provider = fakeProvider({ rc: '1000000', reserved: '900000' });
  const tx = newTx(provider);
  await assert.rejects(estimateMana(tx), (e) => e instanceof ManaError && e.kind === 'mana_reserved' && e.rcUsed === 352385n && /Nothing was sent/.test(e.message));
  assert.ok(provider.sent.every((s) => s.broadcast === false));
  assert.deepEqual(tx.transaction.signatures, []);
});

test('no Mana at all: out_of_mana before anything is signed', async () => {
  const provider = fakeProvider({ rc: '0' });
  await assert.rejects(estimateMana(newTx(provider)), { name: 'ManaError', kind: 'out_of_mana' });
  assert.equal(provider.sent.length, 0);
});

test('a dry run that runs out of Mana means the account does not have enough', async () => {
  const provider = fakeProvider({ rc: '100000', dryRunError: '{"error":"insufficient rc","code":104,"logs":["transaction reverted: insufficient rc"]}' });
  const tx = newTx(provider);
  await assert.rejects(estimateMana(tx), (e) => e.kind === 'out_of_mana' && e.cause instanceof Error);
  assert.deepEqual(tx.transaction.signatures, [], 'the dry-run signature is thrown away');
});

test('a dry run the contract refuses throws the node error, explained, and keeps no signature', async () => {
  const text = '{"error":"\'from\' has insufficient balance","code":1,"logs":["transaction reverted: \'from\' has insufficient balance"]}';
  const provider = fakeProvider({ dryRunError: text });
  const tx = newTx(provider);
  await assert.rejects(estimateMana(tx), (e) => e.message === text && e.explained.kind === 'reverted');
  assert.deepEqual(tx.transaction.signatures, []);
  assert.equal(provider.sent.length, 1);
});

test('a reverted receipt from the dry run is an error too', async () => {
  const provider = fakeProvider({ reverted: true });
  await assert.rejects(estimateMana(newTx(provider)), (e) => e.explained.kind === 'reverted' && e.receipt.reverted === true);
});

test('unexpected node errors pass through unchanged', async () => {
  const provider = fakeProvider({ dryRunError: 'something odd' });
  await assert.rejects(estimateMana(newTx(provider)), (e) => e.message === 'something odd' && e.explained === undefined);
});

test('checks its arguments', async () => {
  await assert.rejects(estimateMana(), TypeError);
  await assert.rejects(estimateMana({}), TypeError);
  await assert.rejects(estimateMana(new Transaction({ provider: fakeProvider() })), /signer/);
  const signer = new Signer({ privateKey: randomBytes(32) });
  await assert.rejects(estimateMana(new Transaction({ signer })), /provider/);
});
