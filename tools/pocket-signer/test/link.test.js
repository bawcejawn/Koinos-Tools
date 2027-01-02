// Pocket Signer's link with Koinos Tools pages: who may use it, and what it will sign for them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Provider, Signer, Transaction, utils } from 'koilib';
import { MAINNET_CHAIN_ID, KOIN_MAINNET, newKey } from '../src/pocket.js';
import { ACTION_KINDS, APP_ORIGINS, MAX_REQUEST_BYTES, PROTOCOL, appAllowed, checkRequestedTransaction, isLocalOrigin, readMessage } from '../src/link.js';

const TEST_CHAIN = 'EiAAKqFi-puoXnuJTdn7qBGGJa8yd-dcS2P0ciODe4wupQ==';

// A finished, unsigned KOIN transfer from `from`, built offline the way a Koinos Tools page builds one.
async function transferFrom(from, { chainId = MAINNET_CHAIN_ID, payee, to = newKey().address } = {}) {
  const koin = new (await import('koilib')).Contract({ id: KOIN_MAINNET, abi: utils.tokenAbi });
  const { operation } = await koin.functions.transfer({ from, to, value: '100000000' }, { onlyOperation: true });
  const tx = new Transaction({ options: { chainId, payer: from, payee, nonce: utils.encodeBase64url(new Uint8Array([0x08, 0x01])), rcLimit: '10000000' } });
  await tx.pushOperation(operation);
  await tx.prepare();
  return JSON.parse(JSON.stringify(tx.transaction));
}

test('only Koinos Tools may use Pocket Signer from another tab; pages on this computer only in tests', () => {
  assert.deepEqual(APP_ORIGINS, ['https://koinos-tools.pages.dev', 'https://afewpools.com', 'https://www.afewpools.com', 'https://knodegames.com', 'https://www.knodegames.com', 'https://knodegames-new.bawcejawn.workers.dev']);
  for (const o of APP_ORIGINS) assert.equal(appAllowed(o), true, o);
  for (const o of ['http://afewpools.com', 'https://app.afewpools.com', 'https://afewpools.com.evil.example', 'https://knodegames.co', 'https://evil.example', 'https://bawcejawn.github.io', 'https://koinos-tools.pages.dev.evil.example', 'http://koinos-tools.pages.dev', 'https://abc123.koinos-tools.pages.dev', 'https://koinos-tools-x.pages.dev', 'null', '', undefined, 'https://pocket-signer.pages.dev']) {
    assert.equal(appAllowed(o), false, String(o));
  }
  assert.equal(appAllowed('http://127.0.0.1:8123'), false, 'the real site never answers a local page');
  assert.equal(appAllowed('http://127.0.0.1:8123', { testAllowed: true }), true);
  assert.equal(appAllowed('http://localhost:9000', { testAllowed: true }), true);
  assert.equal(isLocalOrigin('http://127.0.0.1.evil.example'), false);
  assert.equal(isLocalOrigin('https://localhost:1'), false);
});

test('readMessage takes only our own messages, of the types asked for', () => {
  assert.deepEqual(readMessage({ protocol: PROTOCOL, type: 'sign', id: 'a1' }, ['sign']), { protocol: PROTOCOL, type: 'sign', id: 'a1' });
  assert.equal(readMessage({ protocol: PROTOCOL, type: 'sign', id: 'a1' }, ['accounts']), null);
  assert.equal(readMessage({ protocol: 'other', type: 'sign' }, ['sign']), null);
  assert.equal(readMessage({ protocol: PROTOCOL, type: 'sign', id: '<img>' }, ['sign']), null);
  assert.equal(readMessage('hello', ['sign']), null);
  assert.equal(readMessage(null, ['sign']), null);
});

test('a page\'s transaction is signed only when it is this key\'s, on mainnet, and its id and actions match', async () => {
  const s = newKey();
  const tx = await transferFrom(s.address);
  const ok = await checkRequestedTransaction(tx, { address: s.address, chainIds: [MAINNET_CHAIN_ID] });
  assert.equal(ok.id, tx.id);

  const signed = await s.signRequested(tx, { chainIds: [MAINNET_CHAIN_ID] });
  assert.equal(signed.signatures.length, 1);
  const recovered = Signer.recoverAddress(utils.toUint8Array(signed.id.slice(6)), utils.decodeBase64url(signed.signatures[0]));
  assert.equal(recovered, s.address, 'the signature is by this key, over this id');
  assert.deepEqual(signed.operations, tx.operations);

  const refuse = (t, re, chainIds = [MAINNET_CHAIN_ID]) => assert.rejects(s.signRequested(t, { chainIds }), re);
  await refuse(await transferFrom(newKey().address), /another wallet/);
  await refuse(await transferFrom(s.address, { chainId: TEST_CHAIN }), /another network/);
  await refuse(tx, /another network/, []);
  // another account's nonce: the payee is someone else, even though this key pays the Mana
  await refuse(await transferFrom(s.address, { payee: newKey().address }), /another wallet/);

  // The box would show one thing while the key signed another:
  const swapped = structuredClone(tx);
  swapped.operations[0].call_contract.args = (await transferFrom(s.address)).operations[0].call_contract.args;
  await refuse(swapped, /do not match/);
  const otherId = structuredClone(tx);
  otherId.id = (await transferFrom(s.address)).id;
  await refuse(otherId, /id does not match/);
  const rc = structuredClone(tx);
  rc.header.rc_limit = '99999999999';
  await refuse(rc, /id does not match/);
  const noRoot = structuredClone(tx);
  delete noRoot.header.operation_merkle_root;
  noRoot.id = Transaction.computeTransactionId(noRoot.header);
  await refuse(noRoot, /fingerprint/);

  // Security review 2026-12-22: every field written exactly as it is signed. Each odd one is re-prepared, so its id
  // and fingerprint match: only the canonical check stops it.
  const prepared = async (change) => {
    const t = structuredClone(tx);
    delete t.id;
    change(t);
    await Transaction.prepareTransaction(t).catch(() => {});
    if (!t.id) t.id = tx.id;
    return t;
  };
  const ep = tx.operations[0].call_contract.entry_point;
  await refuse(await prepared((t) => { t.operations[0].call_contract.entry_point = ep + 2 ** 32; }), /odd function number/);
  await refuse(await prepared((t) => { t.operations[0].call_contract.entry_point = -1; }), /odd function number/);
  await refuse(await prepared((t) => { t.operations[0].call_contract.entry_point = ep + 0.5; }), /odd function number/);
  await refuse(await prepared((t) => { t.operations[0].call_contract.entry_point = String(ep); }), /odd function number/);
  await refuse(await prepared((t) => { t.operations[0].call_contract.extra = 1; }), /extra fields/);
  await refuse({ ...structuredClone(tx), header: { ...tx.header, extra: 'x' } }, /extra fields/);
  await refuse(await prepared((t) => { t.extra = 'x'; }), /extra fields/);
  await refuse(await prepared((t) => { t.header.rc_limit = '018446744073709551615'; }), /odd Mana limit/);
  await refuse(await prepared((t) => { t.header.rc_limit = '18446744073709551616'; }), /odd Mana limit/);
  await refuse(await prepared((t) => { t.header.rc_limit = 100000000; }), /odd Mana limit/);
  await refuse(await prepared((t) => { t.operations[0].call_contract.args += '!'; }), /odd way/);
  await refuse(await prepared((t) => { t.header.nonce = 'KAE+'; }), /odd way/);
  await refuse({ ...structuredClone(tx), header: { ...tx.header, chain_id: tx.header.chain_id.replace(/_/g, '/') } }, /odd way/);
  await refuse({ ...structuredClone(tx), header: { ...tx.header, operation_merkle_root: `${tx.header.operation_merkle_root}!` } }, /odd way/);
  await refuse(await prepared((t) => { t.operations[0].call_contract.args = 12; }), /odd way/);
  await refuse(await prepared((t) => { t.operations[0].call_contract.contract_id = `${t.operations[0].call_contract.contract_id}0`; }), /odd contract address/);
  await refuse({ ...structuredClone(tx), header: { ...tx.header, payer: 'not-an-address' } }, /odd account/);
  await refuse({ ...structuredClone(tx), header: { ...tx.header, payee: `${s.address}0` } }, /odd account|another wallet/);

  // One kind per action: two kinds in one action (the chain keeps only one), unknown kinds, system settings
  const two = structuredClone(tx);
  two.operations[0].upload_contract = { contract_id: s.address, bytecode: 'AA' };
  await refuse(two, /does not sign/);
  await refuse({ ...structuredClone(tx), operations: [{ set_system_call: { call_id: 1 } }] }, /does not sign/);
  // A page can never upload code to the person's account (that hands the account to the code):
  await refuse({ ...structuredClone(tx), operations: [{ upload_contract: { contract_id: s.address, bytecode: 'AA' } }] }, /upload a contract/);
  await refuse({ ...structuredClone(tx), operations: [tx.operations[0], { upload_contract: { contract_id: s.address, bytecode: 'AA' } }] }, /upload a contract/);
  assert.deepEqual([...ACTION_KINDS], ['call_contract']);
  await refuse({ ...structuredClone(tx), operations: [{ call_contract: 'x' }] }, /does not sign/);
  await refuse({ ...structuredClone(tx), operations: [{}] }, /does not sign/);

  // Not plain or not finished:
  await refuse({ header: tx.header, operations: tx.operations }, /not a finished transaction/);
  await refuse({ ...tx, operations: [] }, /1 to 20 actions/);
  await refuse({ ...tx, operations: Array(21).fill(tx.operations[0]) }, /1 to 20 actions/);
  await refuse({ ...tx, signatures: [1] }, /odd signatures/);
  await refuse({ ...tx, padding: 'x'.repeat(MAX_REQUEST_BYTES) }, /too big/);
  const loop = { ...tx };
  loop.self = loop;
  await refuse(loop, /not plain data/);

  s.disconnect();
  await assert.rejects(s.signRequested(tx, { chainIds: [MAINNET_CHAIN_ID] }), /Disconnected/);
});

test('signing a page\'s transaction never touches the network', async () => {
  const s = newKey();
  const tx = await transferFrom(s.address);
  const original = Provider.prototype.call;
  Provider.prototype.call = () => { throw new Error('no network here'); };
  try {
    const signed = await s.signRequested(tx, { chainIds: [MAINNET_CHAIN_ID] });
    assert.equal(signed.signatures.length, 1);
  } finally {
    Provider.prototype.call = original;
  }
});
