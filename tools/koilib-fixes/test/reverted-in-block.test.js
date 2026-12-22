// A node can take a transaction and the block can still revert it. Every tool that sends must then say it failed,
// never "Done": a claim, a stamp, a gift, a payment and a new @name, each against a pretend node whose block
// holds the transaction as reverted. (The same sends with a good receipt must still finish.)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { Signer, Transaction } from 'koilib';
import { describeActionError, runAction } from '../../koincity-stakes/src/actions.js';
import { sendStamp } from '../../proof-of-when/src/stamp.js';
import { createName, describeError as nameError } from '../../names/src/create.js';
import { sendGift } from '../../gift-links/src/direct.js';
import { buildTakeBackOperations, describeError as giftError, sendFreeClaim } from '../../gift-links/src/gifts.js';
import { signAndSend } from '../../kit/src/landed.js';
import { describeError as allowanceError, revokeAllowances } from '../../allowances/src/allowances.js';
import { describeError as launchError } from '../../token-launch/src/launch.js';
import { describeError as lockError, signAndSend as lockPipeline } from '../../token-lock/src/lock.js';
import { SubmitUnknownError } from '../src/index.js';
import { describeError as payError, payRequest } from '../../pay-links/src/pay.js';
import { checkRequest } from '../../pay-links/src/request.js';

const CHAIN = Buffer.from([0x12, 0x20, ...new Array(32).fill(7)]).toString('base64url');
const newSigner = () => new Signer({ privateKey: randomBytes(32).toString('hex') });
const STAKING = newSigner().getAddress();
const LOCKS = newSigner().getAddress();
const TOKEN = newSigner().getAddress();
const TO = newSigner().getAddress();
const LOG = 'transaction reverted: insufficient rc';

// A node that takes everything; its block holds each sent transaction, reverted or not.
function node(reverted) {
  const sent = [];
  const items = () => ({ block_items: [{ receipt: { transaction_receipts: sent.map((id) => ({ id, reverted, logs: reverted ? [LOG] : [], events: [] })) } }] });
  return {
    sent,
    getChainId: async () => CHAIN,
    getNextNonce: async () => 'KAE=',
    getNonce: async () => 0,
    getAccountRc: async () => '1000000000',
    getHeadInfo: async () => ({ head_topology: { id: '0xhead', height: '9' } }),
    call: async (method) => (method.startsWith('block_store.') ? items() : {}),
    readContract: async () => ({}),
    sendTransaction: async (transaction, broadcast = true) => {
      if (broadcast) sent.push(transaction.id);
      const wait = async () => ({ blockId: '0xblock', blockNumber: 9 });
      return { transaction: { ...transaction, wait }, receipt: { id: transaction.id, rc_used: '1000', reverted: false, events: [], logs: [] } };
    },
  };
}

// Plain reads (names, history) from a node that knows nothing yet.
async function withEmptyReads(run) {
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
  try { return await run(); } finally { globalThis.fetch = real; }
}

const SENDS = {
  'a KoinCity claim': (provider, signer) => runAction({ provider, signer, action: 'claim', params: { pool: 1, user: signer.getAddress() }, contracts: { staking: STAKING, locks: LOCKS }, network: 'test' }),
  'a Proof of when stamp': (provider, signer) => sendStamp({ provider, signer, from: signer.getAddress(), sha: 'a'.repeat(64), network: 'test', koin: TOKEN, to: TO }),
  'a gift': (provider, signer) => sendGift({ provider, signer, from: signer.getAddress(), to: TO, token: TOKEN, raw: 5n, network: 'test' }),
  'a payment': async (provider, signer) => payRequest({
    provider, nodeUrl: 'https://n.test', signer, payer: signer.getAddress(), request: await checkRequest({ to: TO, token: TOKEN, amount: '5', id: 'AbCdEfGh1234' }), raw: 5n, network: 'test', confirmTries: 1,
  }),
};

const ALLOWANCE = (provider, signer) => revokeAllowances({ provider, signer, owner: signer.getAddress(), items: [{ token: TOKEN, spender: TO }], network: 'test' });
SENDS['an allowance cancel'] = ALLOWANCE;

for (const [what, send] of Object.entries(SENDS)) {
  test(`${what} the block reverted is an error with its reason; one that worked is done`, async () => {
    const bad = node(true);
    await assert.rejects(withEmptyReads(() => send(bad, newSigner())), (e) => /reverted/.test(e.message) && e.message.includes(LOG));
    assert.equal(bad.sent.length, 1, 'it really was sent');
    const good = await withEmptyReads(() => send(node(false), newSigner()));
    assert.equal(good.blockNumber, 9);
  });
}

test('an @name the block reverted says so, not "look it up again in a minute"', async () => {
  const run = (provider) => {
    const signer = newSigner();
    return withEmptyReads(() => createName({ provider, nodeUrl: 'https://n.test', signer, owner: signer.getAddress(), name: 'alice', contract: TOKEN, network: 'test' }));
  };
  await assert.rejects(run(node(true)), (e) => /reverted/.test(e.message) && !/did not confirm it in time/.test(nameError(e, 'confirm')));
  await assert.rejects(run(node(false)), /does not point to your wallet yet/, 'not reverted, only not readable yet');
});

test('the words people read name the failure, never "it may still go through"', () => {
  const e = Object.assign(new Error(`The block reverted it (the Mana it used is still spent): ${LOG}`), { revertedInBlock: true });
  assert.match(describeActionError(e, 'wait'), /^It failed on chain, so nothing moved/);
  assert.match(describeActionError(new Error('timeout'), 'wait'), /may still go through/);
  assert.doesNotMatch(payError(e, 'confirm'), /did not confirm it in time/);
});

test('a free gift claim the block reverted is never "Claimed!": it says the free try is used up', async () => {
  await assert.rejects(freeClaim(node(true)), (e) => {
    // what the page shows, not "raise the Mana limit" (nobody can) or "did not confirm it in time" (it did fail)
    assert.match(giftError(e, 'confirm'), /^The free claim was sent but failed \(transaction reverted: insufficient rc\), so the gift's free try is used up/);
    return true;
  });
  assert.equal((await freeClaim(node(false))).blockNumber, 9);
});

// The node took the transaction, but its answer to the send is `error`.
function lossy(error) {
  const p = node(false);
  const { sendTransaction } = p;
  p.sendTransaction = async (transaction, broadcast = true) => { const r = await sendTransaction(transaction, broadcast); if (broadcast) throw error; return r; };
  return p;
}
const built = async (provider, sign = true) => {
  const signer = newSigner();
  const tx = new Transaction({ signer, provider, options: { chainId: CHAIN, payer: signer.getAddress(), rcLimit: '1000', nonce: 'KAE=' } });
  for (const o of await buildTakeBackOperations(TOKEN, '7')) await tx.pushOperation(o);
  await tx.prepare();
  if (sign) await tx.sign();
  return tx;
};
const freeClaim = async (provider) => sendFreeClaim({ transaction: await built(provider), provider, waitMs: 1000 });
const lockSend = async (provider) => lockPipeline(await built(provider, false), () => {}, () => {}, 1000);
const LOST = ['request timed out', 'Unexpected token \'r\', "rpc failed"... is not valid JSON', '{"error":"rpc failed, context deadline exceeded","code":-32603}'];

test('a gift\'s free claim whose answer got lost is never "Nothing was sent": it says to look first', async () => {
  const noBlock = node(false);
  noBlock.call = async (method) => { if (method.startsWith('block_store.')) throw new Error('timeout'); return {}; };
  for (const p of [...LOST.map((m) => lossy(new Error(m))), lossy(new SubmitUnknownError('no answer', { txId: 'x' })), noBlock]) {
    await assert.rejects(freeClaim(p), (e) => {
      const words = giftError(e, 'send');
      assert.equal(e.unconfirmed, true);
      assert.ok(words.startsWith(`It was sent (transaction ${p.sent[0]}), but the result is not confirmed.`), words);
      assert.match(words, /Reload this page.*only ever paid out once/);
      assert.doesNotMatch(words, /Nothing was sent/);
      return true;
    });
    assert.equal(p.sent.length, 1);
  }
});

test('a free claim the chain itself refused still says why, and that nothing was sent', async () => {
  const refusal = '{"error":"transfers are frozen","code":1,"logs":["transaction reverted: transfers are frozen"]}';
  await assert.rejects(freeClaim(lossy(new Error(refusal))), (e) => !e.unconfirmed && /^The free claim was refused \(transfers are frozen\)\. Nothing was sent/.test(giftError(e, 'send')));
});

test('token locks, launches and multisig: a lost answer is "sent, not confirmed", a refusal keeps its reason, a revert is final', async () => {
  for (const words of [lockError, launchError]) {
    for (const m of LOST) {
      const p = lossy(new Error(m));
      await assert.rejects(lockSend(p), (e) => e.unconfirmed === true && words(e, 'send') === `It was sent (transaction ${p.sent[0]}), but the result is not confirmed. Look it up in a minute before trying again.`);
    }
    await assert.rejects(lockSend(lossy(new Error('{"error":"insufficient pending account resources","code":104}'))), (e) => !e.unconfirmed && /still held for an earlier transaction/.test(words(e, 'send')));
    await assert.rejects(lockSend(node(true)), (e) => /^It failed on chain, so nothing changed .*insufficient rc/.test(words(e, 'wait')));
  }
  assert.equal((await lockSend(node(false))).blockNumber, 9);
});

test('the shared sending pipeline (gift links, polls, DAO votes, games, egg hunt) says a reverted send failed', async () => {
  const run = async (provider) => {
    const signer = newSigner();
    return signAndSend({ provider, signer, chainId: CHAIN, network: 'test', payer: signer.getAddress(), operations: await buildTakeBackOperations(TOKEN, '7'), waitMs: 1000, onStep: () => {} });
  };
  const bad = node(true);
  await assert.rejects(run(bad), (e) => {
    assert.match(giftError(e, 'wait'), /^It failed on chain, so nothing changed .*insufficient rc/);
    return true;
  });
  assert.equal(bad.sent.length, 1, 'it really was sent');
  assert.equal((await run(node(false))).blockNumber, 9);
});

test('no tool sends through the escrow pipeline without that last look', () => {
  // Escrow and cross-chain swaps have their own audit. The claims upload reads the whole contract back afterwards.
  const own = new Set(['escrow', 'cross-chain-swap', 'airdrop-claims']);
  const root = new URL('../../', import.meta.url);
  const wrong = [];
  for (const tool of readdirSync(root)) {
    const src = new URL(`${tool}/src/`, root);
    if (own.has(tool) || !existsSync(src)) continue;
    for (const f of readdirSync(src).filter((n) => n.endsWith('.js'))) {
      if (`${tool}/${f}` === 'kit/landed.js') continue; // the last look itself
      const text = readFileSync(new URL(f, src), 'utf8');
      if (/import \{[^}]*\bsignAndSend\b[^}]*\} from '[^']*escrow\/src\/escrow\.js'/.test(text)) wrong.push(`${tool}/${f}`);
    }
  }
  assert.deepEqual(wrong, [], 'use tools/kit/src/landed.js');
});

// Every one-press send, with the words its page shows and what they tell the person to look at first.
const ONE_PRESS = {
  'a payment': [SENDS['a payment'], payError, /Press Check again in a minute: pay again only if it still says unpaid\.$/],
  'a gift': [SENDS['a gift'], giftError, /Look in your wallet history in a minute, before you send again: a second gift would be paid too\.$/],
  'a Proof of when stamp': [SENDS['a Proof of when stamp'], (e) => e.message, /Open the proof link in a minute before you stamp again\.$/],
  'an allowance cancel': [ALLOWANCE, allowanceError, /Press Check allowances again in a minute, before cancelling again\.$/],
  'a new @name': [(provider, signer) => createName({ provider, nodeUrl: 'https://n.test', signer, owner: signer.getAddress(), name: 'alice', contract: TOKEN, network: 'test' }), nameError, /Look the name up in a minute before trying again\.$/],
};
for (const [what, [send, words, next]] of Object.entries(ONE_PRESS)) {
  test(`${what} whose answer got lost says it was sent, with its id and where to look, never the node's raw words`, async () => {
    const noBlock = node(false);
    noBlock.sendTransaction = async (transaction, broadcast = true) => {
      const r = await node(false).sendTransaction(transaction, false);
      if (broadcast) noBlock.sent.push(transaction.id);
      return { ...r, transaction: { ...transaction, wait: async () => { throw new Error('Transaction not mined after 90000 ms'); } } };
    };
    for (const p of [...LOST.map((m) => lossy(new Error(m))), lossy(new SubmitUnknownError('no answer', { txId: 'x' })), noBlock]) {
      await assert.rejects(withEmptyReads(() => send(p, newSigner())), (e) => {
        assert.equal(e.unconfirmed, true);
        for (const step of ['send', 'wait']) {
          const said = words(e, step);
          assert.ok(said.startsWith(`It was sent (transaction ${p.sent[0]}), but the result is not confirmed. `), said);
          assert.match(said, next);
        }
        if (what === 'a Proof of when stamp') assert.equal(e.sentId, p.sent[0], 'the page keeps the proof link');
        return true;
      });
      assert.equal(p.sent.length, 1);
    }
  });
  test(`${what} the chain refused at once is not called sent`, async () => {
    const p = lossy(new Error('{"error":"insufficient pending account resources","code":104}'));
    await assert.rejects(withEmptyReads(() => send(p, newSigner())), (e) => !e.unconfirmed && !e.sentId && !/^It was sent/.test(words(e, 'send')));
  });
}

test('a gift its block kept is done, even when the node dies before it says how much arrived', async () => {
  const p = node(false);
  const { call } = p;
  p.call = async (method, params) => { if (method === 'block_store.get_blocks_by_id') throw new Error('timeout'); return call(method, params); };
  const r = await SENDS['a gift'](p, newSigner());
  assert.deepEqual([r.blockNumber, r.arrived], [9, null]);
});

test('after a send nobody could confirm, the pages leave no button that would send a second time', () => {
  const page = (id) => readFileSync(new URL(`../../../site/${id}/app.js`, import.meta.url), 'utf8');
  assert.match(page('gift-links'), /if \(e\?\.unconfirmed \|\| step === 'confirm'\) hidePreview\(\);/);
  assert.match(page('pay-links'), /if \(e\?\.unconfirmed \|\| step === 'confirm'\) state\.paid = null;/);
  // paid, but the node's history lags: the amount from the block counts, so Pay never asks for the same money again
  assert.match(page('pay-links'), /payments\.some\(\(p\) => p\.txId === r\.transactionId\)\) return;[\s\S]*?state\.paid = \{ \.\.\.state\.paid, status: r\.status, paid: r\.paid \};/);
  // a stamp the block refused was sent and used Mana: never "raise the Mana limit"
  assert.match(page('proof-of-when'), /const words = \(e\) => \(e\?\.revertedInBlock \? e\.message :/);
  assert.match(page('names'), /if \(e\?\.unconfirmed\) state\.checked = null;/);
  assert.match(page('proof-of-when'), /if \(e\?\.sentId\) \{[^}]*showLink\(e\.sentId\);/);
});

test('the tools that send one transaction do it in one place only: sendAndWait', () => {
  const sends = (f) => (readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8').match(/\.send\(|\.wait\(/g) ?? []).length;
  assert.equal(sends('kit/src/send-and-wait.js'), 2, 'one send, one wait');
  for (const f of ['escrow/src/escrow.js', 'pay-links/src/pay.js', 'gift-links/src/direct.js', 'names/src/create.js', 'proof-of-when/src/stamp.js', 'allowances/src/allowances.js', 'token-lock/src/lock.js', 'multisig/src/multisig.js', 'gift-links/src/gifts.js']) assert.equal(sends(f), 0, f);
});

test('a stamp whose block could not be read says it was sent, with its id, so nobody pays twice', async () => {
  const provider = node(false);
  provider.call = async (method) => { if (method.startsWith('block_store.')) throw new Error('timeout'); return {}; };
  const signer = newSigner();
  await assert.rejects(SENDS['a Proof of when stamp'](provider, signer), (e) => e.sentId === provider.sent[0] && /was sent .* before you stamp again/.test(e.message));
});
