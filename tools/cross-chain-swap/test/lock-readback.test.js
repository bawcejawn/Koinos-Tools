// A lock, claim or refund its block kept, whose lock can't be read back afterwards: it worked, and the words must say so.
// "Nothing was sent, try again" would make a maker lock a second amount.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Serializer, Signer, utils } from 'koilib';
import { FEE_HTLC_ABI, TEMPLATE_SHA256, sendKoinosAction } from '../src/koinos.js';
import { describeError } from '../../escrow/src/escrow.js';

const ser = new Serializer(FEE_HTLC_ABI.koilib_types, { bytesConversion: true });
const b64 = (u8) => utils.encodeBase64url(u8);
const CHAIN = Buffer.from([0x12, 0x20, ...new Array(32).fill(7)]).toString('base64url');
const newSigner = () => new Signer({ privateKey: randomBytes(32).toString('hex') });
const [HTLC, TOKEN, BOB] = [newSigner(), newSigner(), newSigner()].map((s) => s.getAddress());
const SECRET = '22'.repeat(32);
const HASH = '11'.repeat(32);
const timeout = () => Object.assign(new Error('did not answer within 10 seconds'), { name: 'NodeError', kind: 'timeout' });

// after: what contract reads do once the transaction was sent ('ok', 'timeout', 'behind': the new lock is not there yet)
function node({ sender, receiver = BOB, after = 'ok', reverted = false, state = 1, deadline = Date.now() + 86_400_000 }) {
  const sent = [];
  const m = FEE_HTLC_ABI.methods;
  return {
    sent,
    getChainId: async () => CHAIN,
    getNextNonce: async () => 'KAE=',
    getNonce: async () => 0,
    getAccountRc: async () => '1000000000',
    getHeadInfo: async () => ({ head_block_time: String(Date.now()), head_topology: { id: '0xhead', height: '9' }, last_irreversible_block: '5' }),
    getBlock: async () => ({ block: { header: { timestamp: String(Date.now()) } } }),
    call: async (method) => (method.startsWith('block_store.')
      ? { block_items: [{ receipt: { transaction_receipts: sent.map((id) => ({ id, reverted, logs: reverted ? ['transaction reverted: one lock per hashlock'] : [], events: [] })) } }] } : {}),
    readContract: async (op) => {
      if (sent.length && after === 'timeout') throw timeout();
      if (op.entry_point === m.get_info.entry_point) {
        const count = sent.length && after === 'ok' ? '1' : '0';
        return { result: b64(await ser.serialize({ template: 'koinos-tools-htlc/3', lock_count: count, max_days: 7 }, 'htlc.info')) };
      }
      if (op.entry_point === m.get_lock.entry_point) {
        return { result: b64(await ser.serialize({ id: '1', sender, receiver, token: TOKEN, amount: '100000', hashlock: `0x${HASH}`, deadline: String(deadline), state }, 'htlc.lock')) };
      }
      // the token: the lock contract gave no allowance (an answer that names its owner and lists none)
      return { result: b64(Uint8Array.from([0x0a, 25, ...utils.decodeBase58(HTLC)])) };
    },
    sendTransaction: async (transaction, broadcast = true) => {
      if (broadcast) sent.push(transaction.id);
      return { transaction: { ...transaction, wait: async () => ({ blockId: '0xblock', blockNumber: 9 }) }, receipt: { id: transaction.id, rc_used: '1000', reverted: false, events: [], logs: [] } };
    },
  };
}
const META = (() => {
  const inner = [0x0a, 34, 0x12, 0x20, ...Buffer.from(TEMPLATE_SHA256, 'hex'), 0x18, 1, 0x20, 1, 0x28, 1];
  return b64(Uint8Array.from([0x0a, inner.length, ...inner]));
})();
async function send(o = {}) {
  const signer = newSigner();
  const me = signer.getAddress();
  const provider = node({ sender: me, ...o });
  signer.provider = provider;
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const { method } = JSON.parse(init.body);
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: method === 'chain.invoke_system_call' ? { value: META } : {} }));
  };
  const steps = [];
  const action = o.action ?? 'lock';
  const what = action === 'lock'
    ? { args: { sender: me, receiver: BOB, token: TOKEN, amount: 100000n, hashlock: HASH, deadline: Date.now() + 86_400_000 } }
    : { id: 1n, secret: SECRET };
  try {
    const r = await sendKoinosAction({ provider, nodeUrl: 'http://n', signer, htlc: HTLC, action, onStep: (x) => steps.push(x), waitMs: 1000, ...what });
    return { r, provider, steps };
  } catch (e) {
    return { e, provider, steps };
  } finally {
    globalThis.fetch = real;
  }
}

test('a lock that reads back: done, with its number', async () => {
  const { r, e, provider } = await send();
  assert.equal(e, undefined);
  assert.deepEqual([r.lock.id, r.lock.hashlock, r.transactionId], [1n, HASH, provider.sent[0]]);
});

for (const after of ['timeout', 'behind']) {
  test(`a lock that was made but not read back (${after}) says so with its transaction, never "try again"`, async () => {
    const { e, provider, steps } = await send({ after });
    assert.equal(provider.sent.length, 1, 'exactly one transaction');
    assert.equal(steps.at(-1), 'confirm');
    assert.deepEqual([e.unconfirmed, e.landed, e.transactionId], [true, true, provider.sent[0]]);
    for (const step of ['sign', 'wait', 'confirm']) {
      const said = describeError(e, step);
      assert.ok(said.startsWith(`Your lock was made (transaction ${provider.sent[0]})`), said);
      assert.match(said, /Don't send it again/);
      assert.doesNotMatch(said, /Nothing (new )?was sent|try again/i);
    }
  });
}

test('a claim or a refund that was not read back says it went through, and that claiming again is safe', async () => {
  const claim = await send({ action: 'claim', after: 'timeout' });
  assert.equal(claim.provider.sent.length, 1);
  assert.match(describeError(claim.e, 'confirm'), /^The claim went through \(transaction 0x[0-9a-f]+\).*Claiming again is safe/);
  const refund = await send({ action: 'refund', after: 'timeout', deadline: Date.now() - 1000 });
  assert.equal(refund.provider.sent.length, 1);
  assert.match(describeError(refund.e, 'confirm'), /^The refund went through \(transaction 0x[0-9a-f]+\)/);
});

test('a lock its block refused still says it failed, with the reason', async () => {
  const { e, provider } = await send({ reverted: true, after: 'timeout' });
  assert.equal(provider.sent.length, 1);
  assert.equal(e.revertedInBlock, true);
  assert.match(describeError(e, 'wait'), /^It failed on chain, so nothing changed .*one lock per hashlock/);
});

test('the page keeps an offer as soon as its lock left the wallet, and can look for the lock again', () => {
  const app = readFileSync(new URL('../../../site/cross-chain-swap/app.js', import.meta.url), 'utf8');
  const make = app.slice(app.indexOf("$('make').addEventListener"), app.indexOf('function offerLocked('));
  assert.match(make, /\(x\) => \{ at = x; if \(x === 'send'\) lockSent\(\); step\(x\); \}, lockSent\)/, 'the real step and the sent note go along with the lock');
  assert.match(make, /describeError\(e, at\)/);
  assert.match(make, /if \(e\?\.revertedInBlock \|\| \(at === 'send' && !e\?\.unconfirmed\)\) \{ state\.unread\.delete\(hashlock\); forgetNote\(hashlock\); \}/);
  const find = app.slice(app.indexOf('async function findMakerLock('), app.indexOf('// The swap backup: shown as text'));
  assert.ok(find.indexOf('checkContract(') < find.indexOf('findKoinosLock('), 'only a genuine lock contract is asked');
  for (const k of ['receiver, terms.takerReceive', 'token, terms.give.token', 'lock.amount) !== terms.give.amount']) assert.ok(find.includes(k), k);
  // the offer link is made from the backup, never from a note another page could have changed
  assert.match(app, /offerLocked\(own, lock\)/);
  assert.match(app, /rememberLock\(own, lock\)/);
  assert.ok(make.indexOf('if (unreadOffers().some(') < make.indexOf('newSecret()'), 'no second lock while one is unread');
  // EVM: the same words when the lock's own read fails
  assert.match(app, /Your lock was made \(lock \$\{id\}, transaction \$\{r\.hash\}\)[^\n]*Don't send it again[^\n]*unconfirmed: true/);
});
