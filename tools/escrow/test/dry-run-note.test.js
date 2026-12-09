// Audit AB-006 and AB-009: after the free test run the node holds a signed test copy, so backing out in the wallet
// must not claim "nothing was sent"; and the mainnet chain id is compared as bytes, whatever its base64 spelling.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Signer } from 'koilib';
import { MAINNET_CHAIN_ID, TEST_COPY_NOTE, checkNetwork, describeError, signAndSend } from '../src/escrow.js';

const CHAIN = 'EiAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==';
const fakeProvider = (sent) => ({
  getChainId: async () => CHAIN,
  getNonce: async () => 0,
  getNextNonce: async () => 'KAE=',
  getAccountRc: async () => '100000000',
  call: async (method) => (method === 'mempool.get_reserved_account_rc' ? { rc: '0' } : {}),
  sendTransaction: async (tx, broadcast) => { sent.push({ tx, broadcast }); return { receipt: { rc_used: '1000' }, transaction: tx }; },
});
const op = { call_contract: { contract_id: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', entry_point: 0x27f576ca, args: '' } };

test('backing out after the free test run says the node holds a signed test copy (AB-006)', async () => {
  const real = Signer.fromSeed('koinos-tools test only: dry run note');
  let calls = 0;
  // signs the test copy, then the person says no to the real one
  const signer = Object.assign(Object.create(real), {
    getAddress: () => real.getAddress(),
    signTransaction: async (tx) => { calls += 1; if (calls > 1) throw Object.assign(new Error('Transaction rejected by user'), { fromWallet: true }); return real.signTransaction(tx); },
  });
  const sent = [];
  const payer = real.getAddress();
  const err = await signAndSend({ provider: fakeProvider(sent), signer, chainId: CHAIN, network: 'test', payer, operations: [op], waitMs: 1, onStep: () => {} }).catch((e) => e);
  assert.ok(err instanceof Error);
  assert.equal(sent.length, 1, 'only the test copy reached the node');
  assert.equal(sent[0].broadcast, false);
  assert.equal(err.afterTestRun, true);
  assert.equal(describeError(err, 'sign'), `You said no in Kondor. ${TEST_COPY_NOTE}`);
});

test('with a fixed Mana limit (no test run) backing out still says nothing was sent', async () => {
  const real = Signer.fromSeed('koinos-tools test only: dry run note 2');
  const signer = Object.assign(Object.create(real), { getAddress: () => real.getAddress(), signTransaction: async () => { throw Object.assign(new Error('Transaction rejected by user'), { fromWallet: true }); } });
  const sent = [];
  const err = await signAndSend({ provider: fakeProvider(sent), signer, chainId: CHAIN, network: 'test', payer: real.getAddress(), operations: [op], rcLimit: '1000', waitMs: 1, onStep: () => {} }).catch((e) => e);
  assert.equal(sent.length, 0);
  assert.equal(err.afterTestRun, undefined);
  assert.equal(describeError(err, 'sign'), 'You said no in Kondor. Nothing was sent.');
});

test('checkNetwork compares the chain id as bytes (AB-009)', async () => {
  const other = MAINNET_CHAIN_ID.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '');
  assert.notEqual(other, MAINNET_CHAIN_ID);
  await assert.rejects(checkNetwork({ getChainId: async () => other }, 'test'), /MAINNET/);
  assert.equal(await checkNetwork({ getChainId: async () => other }, 'mainnet'), other);
});

test('every page library says the truth after a test run (AB-006)', async () => {
  const no = Object.assign(new Error('Transaction rejected by user'), { fromWallet: true, afterTestRun: true });
  for (const lib of ['../../token-lock/src/lock.js', '../../pay-links/src/pay.js', '../../names/src/create.js', '../../token-launch/src/launch.js', '../../allowances/src/allowances.js']) {
    const { describeError: d } = await import(lib);
    assert.equal(d(no, 'sign'), `You said no in Kondor. ${TEST_COPY_NOTE}`, lib);
    assert.equal(d({ ...no, message: no.message, afterTestRun: undefined }, 'sign'), 'You said no in Kondor. Nothing was sent.', lib);
  }
});

test('KoinCity stakes and the airdrop say the truth after a test run too (AB-006)', async () => {
  const no = Object.assign(new Error('Transaction rejected by user'), { fromWallet: true, afterTestRun: true });
  const { describeActionError } = await import('../../koincity-stakes/src/actions.js');
  assert.equal(describeActionError(no, 'sign'), `You said no in Kondor. ${TEST_COPY_NOTE}`);
  const { describeSendError } = await import('../../airdrop/src/send.js');
  assert.match(describeSendError(no), new RegExp(`${TEST_COPY_NOTE.replace(/[.]/g, '\\.')}$`));
});
