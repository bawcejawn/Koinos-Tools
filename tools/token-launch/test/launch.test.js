import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTRY } from '../src/abi.js';
import { MAINNET_CHAIN_ID, ONE_WAY, buildLaunchOperations, buildOwnerAction, describeError, launchSummary, launchToken, readLaunchForm, sendOwnerAction, verifyLaunchTransaction, verifyOwnerTransaction } from '../src/launch.js';

const TOKEN = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const OWNER = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const OTHER = '1KD9Es7LBBjA1FY3ViCgQJ7e6WH1ipKbhz';
const GOOD = { name: 'My Token', symbol: 'mytkn', decimals: '8', supply: '1,000,000', owner: OWNER, buyTax: '3', sellTax: '5.5', taxTo: OWNER, burnTax: false, lockCode: true };

test('readLaunchForm: good input becomes exact arguments', () => {
  const { args, problems } = readLaunchForm(GOOD);
  assert.deepEqual(problems, []);
  assert.deepEqual(args, { name: 'My Token', symbol: 'MYTKN', decimals: 8, supply: '100000000000000', owner: OWNER, buy_tax_bps: 300, sell_tax_bps: 550, tax_to: OWNER, lock_code: true });
  // no taxes: no tax wallet needed, and none is set
  assert.equal(readLaunchForm({ ...GOOD, buyTax: '0', sellTax: '', taxTo: '' }).args.tax_to, '');
  assert.equal(readLaunchForm({ ...GOOD, burnTax: true }).args.tax_to, '');
  assert.equal(readLaunchForm({ ...GOOD, lockCode: false }).args.lock_code, false);
});

test('readLaunchForm: every bad field is named in plain words', () => {
  const cases = [
    [{ name: '' }, /Name/], [{ name: 'Émoji 🚀' }, /Name/], [{ name: 'x'.repeat(33) }, /Name/],
    [{ symbol: 'MY-TKN' }, /Symbol/], [{ symbol: 'ABCDEFGHIJK' }, /Symbol/],
    [{ decimals: '19' }, /Decimals/], [{ decimals: '-1' }, /Decimals/],
    [{ supply: '0' }, /more than 0/], [{ supply: '1e9' }, /plain number/], [{ supply: '1.123456789' }, /At most 8 decimals/],
    [{ supply: '184467440737.09551616' }, /more than a Koinos token can hold/],
    [{ owner: 'nope' }, /Owner/], [{ buyTax: '10.01' }, /at most 10%/], [{ sellTax: '-1' }, /number like/],
    [{ sellTax: '2.555' }, /at most 2 decimals/], [{ taxTo: '' }, /Tax wallet/], [{ token: OWNER }, /another wallet/],
    [{ token: OTHER, taxTo: OTHER }, /tax wallet must be another wallet/],
  ];
  for (const [change, why] of cases) {
    const { problems } = readLaunchForm({ ...GOOD, ...change });
    assert.ok(problems.some((p) => why.test(p)), `${JSON.stringify(change)}: ${problems.join(' | ')}`);
  }
  assert.deepEqual(readLaunchForm({ ...GOOD, supply: '184467440737.09551615' }).problems, [], 'the largest supply fits');
});

test('launchSummary says what can and cannot change', () => {
  const text = launchSummary(readLaunchForm(GOOD).args).join(' ');
  assert.match(text, /Buy tax 3%, sell tax 5\.5%/);
  assert.match(text, /Total supply: 1,000,000 MYTKN\./, 'the supply is shown before the wallet opens');
  assert.match(text, /never raise/);
  assert.match(text, /locked forever/);
  assert.match(launchSummary(readLaunchForm({ ...GOOD, buyTax: '0', sellTax: '0' }).args).join(' '), /No taxes\. \(They can never be added later/);
});

async function goodLaunch() {
  const { args } = readLaunchForm(GOOD);
  const operations = JSON.parse(JSON.stringify(await buildLaunchOperations({ token: TOKEN, bytecode: Uint8Array.from([0, 97, 115, 109]), args })));
  const tx = { header: { payer: TOKEN, chain_id: MAINNET_CHAIN_ID, rc_limit: '100', nonce: 'KAE=' }, operations: structuredClone(operations) };
  return { tx, operations, target: { token: TOKEN, operations } };
}

test('buildLaunchOperations: upload with the code lock switch, then initialize', async () => {
  const { operations } = await goodLaunch();
  assert.equal(operations.length, 2);
  const up = operations[0].upload_contract;
  assert.equal(up.contract_id, TOKEN);
  assert.equal(up.bytecode, 'AGFzbQ==');
  assert.equal(up.authorizes_upload_contract, true);
  assert.equal(up.authorizes_call_contract, undefined);
  assert.equal(up.authorizes_transaction_application, undefined);
  assert.equal(JSON.parse(up.abi).methods.initialize.entry_point, ENTRY.initialize);
  assert.equal(operations[1].call_contract.contract_id, TOKEN);
  assert.equal(operations[1].call_contract.entry_point, ENTRY.initialize);
});

test('verifyLaunchTransaction accepts exactly the built launch and refuses every change', async () => {
  const { tx, target } = await goodLaunch();
  verifyLaunchTransaction(tx, target, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', header: { ...tx.header } });
  const cases = {
    'another account pays': (t) => { t.header.payer = OWNER; },
    payee: (t) => { t.header.payee = OWNER; },
    'another chain': (t) => { t.header.chain_id = 'x'; },
    'changed its rc_limit': (t) => { t.header.rc_limit = '999999'; },
    'exactly two operations': (t) => { t.operations.push(t.operations[1]); },
    'first operation is not the upload': (t) => { t.operations.reverse(); },
    'uploads to another address': (t) => { t.operations[0].upload_contract.contract_id = OTHER; },
    'other permissions': (t) => { t.operations[0].upload_contract.authorizes_call_contract = true; },
    'code lock switch is off': (t) => { t.operations[0].upload_contract.authorizes_upload_contract = false; },
    'operations were changed': (t) => { t.operations[0].upload_contract.bytecode = 'AGFzbg=='; },
  };
  for (const [why, change] of Object.entries(cases)) {
    const t = structuredClone(tx);
    change(t);
    assert.throws(() => verifyLaunchTransaction(t, target, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', header: { ...tx.header } }), (e) => /Nothing was sent/.test(e.message) && e.message.includes(why), why);
  }
  const t = structuredClone(tx);
  t.operations[1].call_contract.args = 'AA';
  assert.throws(() => verifyLaunchTransaction(t, target, {}), /operations were changed/);
  assert.throws(() => verifyLaunchTransaction(tx, target, { network: 'test' }), /for mainnet/);
});

test('buildOwnerAction checks the rules before the wallet opens', async () => {
  const settings = { buy_tax_bps: 300, sell_tax_bps: 500, code_locked: false };
  const lower = await buildOwnerAction(TOKEN, 'set_taxes', { buyTax: '1', sellTax: '5' }, settings);
  assert.deepEqual(lower.args, { buy_tax_bps: 100, sell_tax_bps: 500 });
  assert.equal(lower.operation.call_contract.entry_point, ENTRY.set_taxes);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_taxes', { buyTax: '3.01', sellTax: '5' }, settings), /only go down/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_pool', { address: 'x' }, settings), /Paste the address/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_pool', { address: TOKEN }, settings), /itself/);
  assert.match((await buildOwnerAction(TOKEN, 'set_pool', { address: OTHER, enabled: false }, settings)).words, /Unmark/);
  assert.match((await buildOwnerAction(TOKEN, 'set_tax_to', { address: '' }, settings)).words, /Burn/);
  await assert.rejects(buildOwnerAction(TOKEN, 'lock_code', {}, { ...settings, code_locked: true }), /already locked/);
  await assert.rejects(buildOwnerAction(TOKEN, 'transfer_ownership', { address: '' }, settings), /Lock the code first/);
  assert.match((await buildOwnerAction(TOKEN, 'transfer_ownership', { address: '' }, { ...settings, code_locked: true })).words, /Give up ownership forever/);
  await assert.rejects(buildOwnerAction(TOKEN, 'set_tax_to', { address: TOKEN }, settings), /not the token address/);
  await assert.rejects(buildOwnerAction(TOKEN, 'mint', {}, settings), /Unknown action/);
  assert.deepEqual([...ONE_WAY], ['lock_code', 'transfer_ownership']);
});

test('verifyOwnerTransaction refuses anything but the one built call, paid by the owner', async () => {
  const { operation } = await buildOwnerAction(TOKEN, 'set_pool', { address: OTHER }, null);
  const tx = { header: { payer: OWNER, chain_id: 'test', rc_limit: '1', nonce: 'KAE=' }, operations: [structuredClone(operation)] };
  const target = { owner: OWNER, token: TOKEN, operation };
  verifyOwnerTransaction(tx, target, { network: 'test' });
  const bad = [
    (t) => { t.header.payer = TOKEN; },
    (t) => { t.operations.push(t.operations[0]); },
    (t) => { t.operations[0].call_contract.contract_id = OTHER; },
    (t) => { t.operations[0].call_contract.args = 'AA'; },
    (t) => { t.operations[0] = { upload_contract: {} }; },
  ];
  for (const change of bad) {
    const t = structuredClone(tx);
    change(t);
    assert.throws(() => verifyOwnerTransaction(t, target, { network: 'test' }), /Nothing was sent/);
  }
});

test('launchToken and sendOwnerAction refuse before anything is signed', async () => {
  let signed = 0;
  const signer = { getAddress: () => TOKEN, signTransaction: async () => { signed += 1; } };
  const provider = { getChainId: async () => MAINNET_CHAIN_ID };
  await assert.rejects(launchToken({ provider, nodeUrl: 'http://x', signer, bytecode: new Uint8Array(4), form: { ...GOOD, sellTax: '20' }, network: 'mainnet' }), /at most 10%/);
  await assert.rejects(launchToken({ provider, nodeUrl: 'http://x', signer, bytecode: new Uint8Array(4), form: GOOD, network: 'test' }), /MAINNET, but a test chain/);
  await assert.rejects(launchToken({ provider, nodeUrl: 'http://x', signer, bytecode: new Uint8Array(4), form: GOOD, network: 'mainnet' }), /not the current build published by Koinos Tools/);
  await assert.rejects(sendOwnerAction({ provider, nodeUrl: 'http://x', signer, token: TOKEN, action: 'lock_code', params: {}, network: 'test' }), /MAINNET/);
  assert.equal(signed, 0);
});

test('describeError in plain words', () => {
  assert.match(describeError(Object.assign(new Error('x'), { name: 'ManaError' }), 'estimate'), /send some KOIN to the NEW token account/);
  assert.match(describeError(Object.assign(new Error('User rejected'), { fromWallet: true }), 'sign'), /You said no in Kondor/);
  assert.match(describeError(new Error('The transaction is not the one that was built (x). Nothing was sent.'), 'sign'), /^Stopped for your safety/);
  assert.match(describeError(new Error('timeout'), 'wait'), /did not confirm it in time/);
});
