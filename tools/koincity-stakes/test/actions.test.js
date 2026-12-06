// KoinCity actions: the calls are exactly KoinCity's layout, and anything else is refused before sending.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACTIONS, ActionError, buildOperation, describeAction, describeActionError, encodeArgs, runAction, verifyAction } from '../src/actions.js';
import { MAINNET } from '../src/stakes.js';
import { MAINNET_CHAIN_ID } from '../../allowances/src/allowances.js';
import { addressBytes, base64ToBytes, decodeFields } from '../../upgrade-transparency/src/upgrades.js';

const USER = '1AdzuXSpC6K9qtXdCBgD5NUpDNwHjMgrc9';
const OTHER = '1JpcbhG3PtPyDS8yumjoBC4EPHnN9tQVwQ';

test('entry points are the ones in KoinCity\'s mainnet ABI', () => {
  assert.equal(ACTIONS.claim.entry, 3709549617);
  assert.equal(ACTIONS.unstake.entry, 1161580635);
  assert.equal(ACTIONS.unlock.entry, 2862168187);
});

test('arguments: pool id = 1, user = 2, amount = 3; lock id = 1', async () => {
  const claim = decodeFields(await encodeArgs('claim', { pool: 7, user: USER }));
  assert.equal(claim[1][0], 7n);
  assert.deepEqual([...claim[2][0]], [...(await addressBytes(USER))]);
  const unstake = decodeFields(await encodeArgs('unstake', { pool: 7, user: USER, amount: 12345678901n }));
  assert.equal(unstake[3][0], 12345678901n);
  const unlock = decodeFields(await encodeArgs('unlock', { lock: 42 }));
  assert.deepEqual(Object.keys(unlock), ['1']);
  assert.equal(unlock[1][0], 42n);
});

test('bad numbers and addresses are refused', async () => {
  await assert.rejects(encodeArgs('claim', { pool: 0, user: USER }), /pool number/);
  await assert.rejects(encodeArgs('claim', { pool: '1; x', user: USER }), /pool number/);
  await assert.rejects(encodeArgs('claim', { pool: 2 ** 32, user: USER }), /pool number/);
  await assert.rejects(encodeArgs('unstake', { pool: 1, user: USER, amount: 0n }), /more than 0/);
  await assert.rejects(encodeArgs('unlock', { lock: -1 }), /lock number/);
  await assert.rejects(encodeArgs('claim', { pool: 1, user: 'nope' }));
  await assert.rejects(encodeArgs('steal', {}), /Unknown action/);
});

const tx = (op, over = {}) => ({ header: { payer: USER, chain_id: MAINNET_CHAIN_ID, ...over }, operations: [op] });

test('verify: the built call passes; any change is refused', async () => {
  const params = { pool: 3, user: USER };
  const op = await buildOperation('claim', params);
  assert.equal(op.call_contract.contract_id, MAINNET.staking);
  await verifyAction(tx(op), 'claim', params, { network: 'mainnet' });
  const lockOp = await buildOperation('unlock', { lock: 9 });
  assert.equal(lockOp.call_contract.contract_id, MAINNET.locks);
  await verifyAction({ header: { payer: USER, chain_id: MAINNET_CHAIN_ID }, operations: [lockOp] }, 'unlock', { lock: 9, user: USER }, { network: 'mainnet' });

  await assert.rejects(verifyAction(tx(op, { payer: OTHER }), 'claim', params), /another account pays/);
  await assert.rejects(verifyAction(tx(op, { payee: OTHER }), 'claim', params), /payee/);
  await assert.rejects(verifyAction(tx(op), 'claim', params, { network: 'test' }), /for mainnet/);
  await assert.rejects(verifyAction(tx(op), 'claim', params, { chainId: 'x' }), /another chain/);
  await assert.rejects(verifyAction({ ...tx(op), operations: [op, op] }, 'claim', params), /exactly one/);
  const other = { call_contract: { ...op.call_contract, contract_id: OTHER.replace('Jp', 'Jq') } };
  await assert.rejects(verifyAction(tx(other), 'claim', params), /calls something else/);
  const forOther = await buildOperation('claim', { pool: 3, user: OTHER });
  await assert.rejects(verifyAction(tx(forOther), 'claim', params), /another wallet/);
  const otherPool = await buildOperation('claim', { pool: 4, user: USER });
  await assert.rejects(verifyAction(tx(otherPool), 'claim', params), /not the expected/);
  const asUnstake = { call_contract: { ...op.call_contract, entry_point: ACTIONS.unstake.entry } };
  await assert.rejects(verifyAction(tx(asUnstake), 'claim', params), /calls something else/);
  const extra = { call_contract: { ...op.call_contract, extra: 1 } };
  await assert.rejects(verifyAction(tx(extra), 'claim', params), /extra fields/);
  await assert.rejects(verifyAction(tx(op, { rc_limit: '9' }), 'claim', params, { header: { payer: USER, chain_id: MAINNET_CHAIN_ID, rc_limit: '1' } }), /changed its rc_limit/);
});

test('verify: unstake amount must match', async () => {
  const params = { pool: 3, user: USER, amount: 100n };
  const op = await buildOperation('unstake', { ...params, amount: 101n });
  await assert.rejects(verifyAction(tx(op), 'unstake', params), /not the expected/);
  const ok = await buildOperation('unstake', params);
  assert.ok(base64ToBytes(ok.call_contract.args).length > 0);
  await verifyAction(tx(ok), 'unstake', params);
});

test('plain words before the wallet opens', () => {
  assert.match(describeAction('claim', { pool: 2, title: 'KOIN pool' }), /Claim the rewards waiting in "KOIN pool"/);
  assert.match(describeAction('unstake', { pool: 2, amountText: '5 VHP' }), /Take 5 VHP out of "pool 2"/);
  assert.match(describeAction('unlock', { lock: 4 }), /Unlock "lock 4"/);
});

test('on mainnet only KoinCity\'s own contracts are called, whatever the page passes', async () => {
  const provider = { call: () => { throw new Error('the node must not be asked'); } };
  const signer = { getAddress: () => USER };
  await assert.rejects(runAction({ provider, signer, action: 'claim', params: { pool: 1, user: USER }, contracts: { staking: MAINNET.locks, locks: MAINNET.locks }, network: 'mainnet' }), /only calls KoinCity's own contracts/);
  await assert.rejects(runAction({ provider, signer, action: 'claim', params: { pool: 1, user: OTHER }, network: 'mainnet' }), /not the wallet these stakes belong to/);
  await assert.rejects(runAction({ provider, signer, action: 'claim', params: { pool: 1, user: USER }, network: 'other' }), /network must be/);
});

test('error words: never "nothing was sent" once it was handed to the node', () => {
  assert.match(describeActionError(new Error('timeout'), 'wait'), /may still go through/);
  assert.match(describeActionError(new Error('fetch failed'), 'send'), /may still go through/);
  assert.match(describeActionError(new Error('Request rejected by user'), 'sign'), /You said no in Kondor. Nothing was sent/);
  assert.doesNotMatch(describeActionError(new Error('reverted: access denied'), 'wait'), /Nothing was sent/);
  assert.match(describeActionError(new ActionError('The wallet changed the transaction. Nothing was sent.'), 'sign'), /wallet changed/);
  assert.match(describeActionError(new Error('node down'), 'estimate'), /did not go through: node down/);
  return encodeArgs('unstake', { pool: 1, user: USER, amount: 2n ** 64n }).then(() => assert.fail(), (e) => assert.match(e.message, /too large/));
});
