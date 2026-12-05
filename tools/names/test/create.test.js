import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ENTRY, MAINNET_CHAIN_ID, NICKNAMES_MAINNET, encodeMessage, mintArgs, toBase64Url } from '../src/names.js';
import { buildMintOperation, createName, describeError, verifyMintTransaction } from '../src/create.js';
import { addressBytes } from '../../mana-calculator/src/chain.js';

const OWNER = '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq';
const OTHER = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const C = NICKNAMES_MAINNET;
const target = { owner: OWNER, contract: C, name: 'alice' };

async function goodTx() {
  const op = await buildMintOperation(C, OWNER, 'alice');
  return { tx: { header: { payer: OWNER, chain_id: MAINNET_CHAIN_ID, rc_limit: '100', nonce: 'KAE=' }, operations: [structuredClone(op)] }, op };
}

test('buildMintOperation: mint to the owner, the cleaned name; bad names refused', async () => {
  const op = await buildMintOperation(C, OWNER, '@Alice');
  assert.equal(op.call_contract.contract_id, C);
  assert.equal(op.call_contract.entry_point, ENTRY.mint);
  assert.equal(op.call_contract.args, await mintArgs(OWNER, 'alice'));
  await assert.rejects(buildMintOperation(C, OWNER, 'ab'), /3 to 32/);
});

test('verifyMintTransaction accepts exactly the built mint', async () => {
  const { tx, op } = await goodTx();
  verifyMintTransaction(tx, target, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', operation: op, header: { ...tx.header } });
});

test('verifyMintTransaction refuses every change', async () => {
  const cases = {
    'another account pays': (t) => { t.header.payer = OTHER; },
    'payee': (t) => { t.header.payee = OTHER; },
    'another chain': (t) => { t.header.chain_id = 'x'; },
    'changed its rc_limit': (t) => { t.header.rc_limit = '999999'; },
    'changed its nonce': (t) => { t.header.nonce = 'KAI='; },
    'exactly one operation': (t) => { t.operations.push(t.operations[0]); },
    'not a contract call': (t) => { t.operations[0] = { upload_contract: {} }; },
    'extra parts': (t) => { t.operations[0].call_contract.extra = 1; },
    'another contract': (t) => { t.operations[0].call_contract.contract_id = OTHER; },
    'not a mint': (t) => { t.operations[0].call_contract.entry_point = ENTRY.verify_valid_name; },
    'cannot be read': (t) => { t.operations[0].call_contract.args = toBase64Url([0x18, 1]); },
  };
  for (const [why, change] of Object.entries(cases)) {
    const { tx, op } = await goodTx();
    const header = { ...tx.header };
    change(tx);
    assert.throws(() => verifyMintTransaction(tx, target, { chainId: MAINNET_CHAIN_ID, network: 'mainnet', operation: op, header }), (e) => /Nothing was sent/.test(e.message) && e.message.includes(why), why);
  }
  // To another wallet, or another name.
  const { tx } = await goodTx();
  tx.operations[0].call_contract.args = await mintArgs(OTHER, 'alice');
  assert.throws(() => verifyMintTransaction(tx, target), /another wallet/);
  tx.operations[0].call_contract.args = await mintArgs(OWNER, 'alicf');
  assert.throws(() => verifyMintTransaction(tx, target), /another name/);
  // Same meaning, different bytes (field order swapped): refused when compared with what was built.
  const { tx: t2, op } = await goodTx();
  t2.operations[0].call_contract.args = toBase64Url(encodeMessage([[2, 'bytes', new TextEncoder().encode('alice')], [1, 'bytes', await addressBytes(OWNER)]]));
  assert.throws(() => verifyMintTransaction(t2, target, { operation: op }), /was changed/);
  // A test chain transaction must not be for mainnet; a mainnet one must be.
  const { tx: t3 } = await goodTx();
  assert.throws(() => verifyMintTransaction(t3, target, { network: 'test' }), /for mainnet/);
  t3.header.chain_id = 'test';
  assert.throws(() => verifyMintTransaction(t3, target, { network: 'mainnet' }), /not for mainnet/);
});

test('createName refuses before anything is signed', async () => {
  let signed = 0;
  const signer = { getAddress: () => OWNER, signTransaction: async () => { signed += 1; } };
  const provider = { getChainId: async () => MAINNET_CHAIN_ID };
  const base = { provider, nodeUrl: 'https://n', signer, owner: OWNER, name: 'alice', contract: C, network: 'mainnet' };
  await assert.rejects(createName({ ...base, owner: OTHER }), /not the wallet the name is for/);
  await assert.rejects(createName({ ...base, contract: OTHER }), /only the Koinos Nicknames contract/);
  await assert.rejects(createName({ ...base, contract: 'nope' }), /contract address/);
  await assert.rejects(createName({ ...base, network: 'test' }), /MAINNET/);
  await assert.rejects(createName({ ...base, provider: { getChainId: async () => 'other' } }), /not Koinos mainnet/);
  await assert.rejects(createName({ ...base, provider: null }), /required/);
  assert.equal(signed, 0);
});

test('createName checks what the wallet signs for the free test run too', async () => {
  const OWNER_OK = OWNER;
  let sentToNode = 0;
  const op = await buildMintOperation(C, OWNER_OK, 'alice');
  // A node: test chain, the name is free; any transaction reaching it is counted.
  const nodeFetch = async (url, init) => {
    const { method } = JSON.parse(init.body);
    if (method === 'chain.read_contract') return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: { result: '' } }));
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: {} }));
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = nodeFetch;
  try {
    const provider = {
      getChainId: async () => Buffer.from([0x12, 0x20, ...new Array(32).fill(7)]).toString('base64url'),
      getNonce: async () => '0',
      getNextNonce: async () => 'KAE',
      getAccountRc: async () => '100000000',
      call: async () => ({}),
      sendTransaction: async () => { sentToNode += 1; return { receipt: {} }; },
    };
    const sneaky = {
      getAddress: () => OWNER_OK,
      signTransaction: async (tx) => {
        const copy = JSON.parse(JSON.stringify(tx));
        copy.operations[0].call_contract.args = await mintArgs(OTHER, 'alice');
        copy.signatures = ['x'];
        return copy;
      },
    };
    await assert.rejects(createName({ provider, nodeUrl: 'https://n', signer: sneaky, owner: OWNER_OK, name: 'alice', contract: C, network: 'test' }), /another wallet/);
    assert.equal(sentToNode, 0);
    void op;
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('describeError in plain words', () => {
  const no = Object.assign(new Error('User rejected the request'), { fromWallet: true });
  assert.equal(describeError(no, 'sign'), 'You said no in Kondor. Nothing was sent.');
  // A "rejected" that is not from the wallet is not reworded as the person's no.
  assert.notEqual(describeError(new Error('transaction rejected'), 'sign'), 'You said no in Kondor. Nothing was sent.');
  assert.match(describeError(new Error('The transaction is not the name that was built (x). Nothing was sent.'), 'sign'), /^Stopped for your safety/);
  assert.match(describeError(new Error('timeout'), 'wait'), /did not confirm it in time/);
});
