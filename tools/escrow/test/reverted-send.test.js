// A block can hold a transaction and still revert it. An escrow or swap send must then say it failed, and say "sent, not
// confirmed" when nobody can tell: never "Done". Pretend nodes and random keys only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Signer } from 'koilib';
import { SubmitUnknownError } from '../../koilib-fixes/src/index.js';
import { buildCancelOperations, describeError, signAndSend } from '../src/escrow.js';
import { signAndSend as landed } from '../../kit/src/landed.js';
import { buildKoinosClaimOperations, buildKoinosRefundOperations } from '../../cross-chain-swap/src/koinos.js';

const CHAIN = Buffer.from([0x12, 0x20, ...new Array(32).fill(7)]).toString('base64url');
const newSigner = () => new Signer({ privateKey: randomBytes(32).toString('hex') });
const CONTRACT = newSigner().getAddress();
const LOG = 'transaction reverted: insufficient rc';

// answer: 'good' | 'reverted' | 'missing' (no receipt in the block) | 'down' (the block can't be read) | 'no block' |
// 'late' (the first two reads fail, then good) | 'late reverted' | 'refused' (the submit itself says reverted) |
// 'silent' (the node dies while the transaction is handed over) | an Error the submit answers with
function node(answer) {
  const sent = [];
  let reads = 0;
  const submitError = answer instanceof Error ? answer : null;
  if (submitError) answer = 'good'; // it did land: the block would say so
  return {
    get reads() { return reads; },
    sent,
    getChainId: async () => CHAIN,
    getNextNonce: async () => 'KAE=',
    getNonce: async () => 0,
    getAccountRc: async () => '1000000000',
    getHeadInfo: async () => ({ head_topology: { id: '0xhead', height: '9' } }),
    call: async (method, params) => {
      if (!method.startsWith('block_store.')) return {};
      reads += 1;
      if (answer === 'down' || (answer.startsWith('late') && reads === 1)) throw new Error('timeout');
      if (answer === 'missing' || (answer.startsWith('late') && reads === 2)) return { block_items: [{}] };
      assert.equal(params.ancestor_start_height, 9);
      const reverted = answer.endsWith('reverted');
      return { block_items: [{ receipt: { transaction_receipts: [{ id: '0xsomeone-else', reverted: !reverted }, ...sent.map((id) => ({ id, reverted, logs: reverted ? [LOG] : [] }))] } }] };
    },
    sendTransaction: async (transaction, broadcast = true) => {
      if (broadcast) sent.push(transaction.id);
      if (broadcast && answer === 'silent') throw new SubmitUnknownError('no answer. It may still have gone through. Check for it before sending it again.', { txId: transaction.id });
      if (broadcast && submitError) throw submitError;
      const wait = async () => { if (answer === 'no block') throw new Error('Transaction not mined after 1000 ms'); return { blockId: '0xblock', blockNumber: 9 }; };
      return { transaction: { ...transaction, wait }, receipt: { id: transaction.id, rc_used: '1000', reverted: broadcast && answer === 'refused', events: [], logs: ['not enough mana'] } };
    },
  };
}

async function run(answer, operations, { send = signAndSend, ...more } = {}) {
  const provider = node(answer);
  const signer = newSigner();
  const options = { provider, signer, chainId: CHAIN, network: 'test', payer: signer.getAddress(), operations: await operations(), waitMs: 1000, onStep: () => {}, ...more };
  const out = await send(options).then((result) => ({ result }), (error) => ({ error }));
  assert.equal(provider.sent.length, 1, 'it really was sent');
  return { ...out, id: provider.sent[0], reads: provider.reads };
}

const SENDS = {
  'an escrow cancel': [() => buildCancelOperations(CONTRACT, { id: 7n })],
  'a swap refund': [() => buildKoinosRefundOperations(CONTRACT, 7n)],
  'a swap claim (fixed Mana limit)': [() => buildKoinosClaimOperations(CONTRACT, 7n, '0x' + 'ab'.repeat(32)), { rcLimit: 1000n }],
};
for (const [what, send] of Object.entries(SENDS)) {
  test(`${what} the block reverted is a failure with its reason, not "Done"`, async () => {
    for (const answer of ['reverted', 'late reverted', 'refused']) {
      const { error } = await run(answer, ...send);
      assert.equal(error?.revertedInBlock, true, answer);
      for (const step of ['wait', 'sign']) assert.match(describeError(error, step), /^It failed on chain, so nothing changed .*(insufficient rc|not enough mana)$/);
    }
  });
  test(`${what} nobody could confirm is "sent, not confirmed", with its id`, async () => {
    await Promise.all(['missing', 'down', 'no block', 'silent'].map(async (answer) => {
      const { error, id } = await run(answer, ...send);
      assert.equal(error?.unconfirmed, true, answer);
      assert.equal(error.revertedInBlock, undefined);
      for (const step of ['wait', 'sign']) assert.equal(describeError(error, step), `It was sent (transaction ${id}), but the result is not confirmed. Look it up in a minute before trying again.`);
    }));
  });
  test(`${what} that worked is done, also when the node needs a moment`, async () => {
    for (const answer of ['good', 'late']) assert.equal((await run(answer, ...send)).result?.blockNumber, 9, answer);
  });
}

const LOST = ['request timed out', 'rpc failed, context deadline exceeded', 'Unexpected token \'r\', "rpc failed"... is not valid JSON', 'undefined error', '{"error":"rpc failed, context deadline exceeded","code":-32603}',
  '{"error":"insufficient rc: request timed out","code":1}', '{"error":"rpc failure","code":-1008}', '{"error":"internal error","code":-32603}', '{"error":"internal error","code":100}'];
const REFUSED = {
  '{"error":"insufficient pending account resources","code":104}': /still held for an earlier transaction.*Nothing was sent/,
  '{"error":"invalid transaction nonce","code":108}': /was not accepted/,
  // a contract that names its deadline refused it: not a timeout
  '{"error":"this deal\'s deadline has passed","code":1,"logs":["transaction reverted: this deal\'s deadline has passed"]}': /refused this transaction: this deal's deadline has passed/,
  '{"error":"the auction timed out","code":1,"logs":["transaction reverted: the auction timed out"]}': /refused this transaction: the auction timed out/,
  '{"error":"swap deadline exceeded","code":1,"logs":["transaction reverted: swap deadline exceeded"]}': /refused this transaction: swap deadline exceeded/,
  // refusals known by the chain's code alone
  '{"error":"pending transaction limit exceeded","code":-206,"logs":[]}': /pending transaction limit exceeded/,
  '{"error":"signature is not valid","code":-202}': /signature is not valid/,
  '{"error":"network bandwidth limit exceeded","code":-1012}': /network bandwidth limit exceeded/,
  '{"error":"not allowed","code":103}': /not allowed/,
};
for (const [name, send] of Object.entries({ escrow: signAndSend, 'every other tool': landed })) {
  test(`${name}: a send the node answered with a timeout or a broken answer may have gone through`, async () => {
    for (const m of LOST) {
      const { error, id } = await run(new Error(m), ...SENDS['an escrow cancel'], { send });
      assert.equal(error?.unconfirmed, true, m);
      assert.equal(describeError(error, 'send'), `It was sent (transaction ${id}), but the result is not confirmed. Look it up in a minute before trying again.`);
    }
  });
  test(`${name}: the chain's own refusal keeps its reason and is never "it was sent"`, async () => {
    for (const [m, words] of Object.entries(REFUSED)) {
      const { error } = await run(new Error(m), ...SENDS['an escrow cancel'], { send });
      assert.equal(error?.message, m);
      assert.equal(error.unconfirmed, undefined);
      assert.match(describeError(error, 'send'), words);
    }
  });
}

test('a send the block kept is done after one read: no second read that could fail', async () => {
  const { result, reads } = await run('good', ...SENDS['an escrow cancel'], { send: landed });
  assert.equal(result?.blockNumber, 9);
  assert.equal(reads, 1);
});

test('out of Mana in the block is never called "Nothing was sent"', async () => {
  const error = Object.assign(new Error('It failed on chain, so nothing changed: not enough mana'), { revertedInBlock: true });
  assert.doesNotMatch(describeError(error, 'wait'), /Nothing was sent/);
});

test('a claim nobody could confirm is told to claim again, not to wait', async () => {
  const koinos = readFileSync(new URL('../../cross-chain-swap/src/koinos.js', import.meta.url), 'utf8');
  const [, note] = /retryNote: '([^']+)'/.exec(koinos) ?? [];
  assert.match(String(note), /Claiming again is safe/);
  assert.match(koinos, /const claimOptions = action === 'claim' \|\| action === 'claim_to' \? \{[\s\S]*?retryNote[\s\S]*?\} : \{\};/);
  const { error, id } = await run('missing', ...SENDS['a swap claim (fixed Mana limit)'].slice(0, 1), { rcLimit: 1000n, retryNote: note });
  assert.equal(describeError(error, 'wait'), `It was sent (transaction ${id}), but the result is not confirmed. ${note}`);
});

test('escrow and swap code wait for a block in one place only, and that place reads the receipt', () => {
  const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.equal((read('../src/escrow.js').match(/\.wait\(/g) ?? []).length, 0);
  assert.equal((read('../../kit/src/send-and-wait.js').match(/\.wait\(/g) ?? []).length, 1);
  assert.match(read('../../kit/src/send-and-wait.js'), /async function waitUntilLanded[\s\S]*?\.wait\('byBlock'[\s\S]*?blockReceipt\(/);
  assert.equal((read('../../cross-chain-swap/src/koinos.js').match(/\.wait\(/g) ?? []).length, 0);
});
