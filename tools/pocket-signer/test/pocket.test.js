// Pocket Signer's key handling, with keys made at run time (never a real key). Nothing here reaches a network:
// the "node" is a stand-in object that records what it was sent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Serializer, Signer, utils } from 'koilib';
import { KOIN_MAINNET, MAINNET_CHAIN_ID, findKey, idleTimer, networkOf, newKey, openKey, prepareSend, toRaw } from '../src/pocket.js';
import { readProofMessage, signerOf } from '../../wallet-proof/src/proof.js';

const TEST_CHAIN = 'EiAAKqFi-puoXnuJTdn7qBGGJa8yd-dcS2P0ciODe4wupQ=='; // any id that is not mainnet's
const tokenSerializer = new Serializer(utils.tokenAbi.koilib_types ?? utils.tokenAbi.types);

const fresh = () => {
  const s = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)) });
  return { wif: s.getPrivateKey('wif'), hex: s.getPrivateKey('hex'), address: s.getAddress() };
};

function fakeNode({ chainId = TEST_CHAIN, rc = '500000000', nonce = 'KAE=' } = {}) {
  const sent = [];
  return {
    sent,
    getChainId: async () => chainId,
    getAccountRc: async () => rc,
    getNextNonce: async () => nonce,
    async sendTransaction(transaction, broadcast) {
      sent.push({ transaction: JSON.parse(JSON.stringify(transaction)), broadcast });
      return { transaction: { ...transaction, wait: async () => ({ blockId: '0x12', blockNumber: 7 }) }, receipt: { id: transaction.id, rc_used: '350000', reverted: false } };
    },
  };
}

test('findKey reads a WIF key, a hex key and a backup file, and names what it got instead', () => {
  const k = fresh();
  assert.deepEqual(findKey(`  ${k.wif}\n`), { kind: 'wif', value: k.wif });
  assert.deepEqual(findKey(k.hex.toUpperCase()), { kind: 'hex', value: k.hex });
  assert.deepEqual(findKey(`0x${k.hex}`), { kind: 'hex', value: k.hex });
  const book = `Koinos guest wallet from the Koinos Tools picture book\nAddress (safe to share): ${k.address}\nPrivate key, WIF (NEVER share this): ${k.wif}\n`;
  assert.deepEqual(findKey(book), { kind: 'wif', value: k.wif });
  assert.throws(() => findKey(''), /Paste your private key/);
  assert.throws(() => findKey(k.address), /address \(safe to share\), not a private key/);
  // 12 lowercase words, made here so the secret scan does not mistake the test for a real phrase
  assert.throws(() => findKey(Array.from({ length: 12 }, (_, i) => 'abcdefghijkl'[i].repeat(4)).join(' ')), /seed phrase/);
  assert.throws(() => findKey(`${k.wif} ${fresh().wif}`), /more than one key/);
  assert.throws(() => findKey('hello'), /not a Koinos private key/);
  assert.throws(() => findKey('x'.repeat(20_001)), /too long/);
});

test('error messages never repeat what was typed', () => {
  const k = fresh();
  const damaged = `${k.wif.slice(0, -1)}${k.wif.endsWith('a') ? 'b' : 'a'}`;
  for (const input of [damaged, `${k.hex.slice(0, 63)}`, 'not a key at all']) {
    try {
      openKey(input);
      assert.fail(`opened ${input.length} chars`);
    } catch (e) {
      assert.ok(!e.message.includes(input.trim()), 'the message must not echo the input');
      assert.ok(!e.message.includes(k.wif.slice(0, 20)));
    }
  }
});

test('openKey gives the same address as koilib for WIF, hex and backup text', () => {
  const k = fresh();
  assert.equal(openKey(k.wif).address, k.address);
  assert.equal(openKey(k.hex).address, k.address);
  assert.equal(openKey(`Address: ${k.address}\nPrivate key, WIF: ${k.wif}`).address, k.address);
  assert.throws(() => openKey('0'.repeat(64)), /damaged/);
  assert.throws(() => openKey('f'.repeat(64)), /damaged/, 'a number past the curve order is not a key');
});

test('a session exposes no key: not in its keys, JSON, or string form', () => {
  const k = fresh();
  const s = openKey(k.wif);
  const shown = [JSON.stringify(s), String(s), Object.keys(s).join(','), JSON.stringify(s.transactionSigner())];
  for (const text of shown) {
    assert.ok(!text.includes(k.wif) && !text.includes(k.hex), 'no key in what a page could read');
  }
  assert.equal(typeof s.transactionSigner().signHash, 'undefined', 'no raw hash signing');
  assert.equal(typeof s.transactionSigner().signMessage, 'undefined', 'no free-form message signing');
  assert.equal(typeof s.signHash, 'undefined');
  assert.equal(typeof s.signMessage, 'undefined');
});

test('disconnect wipes the key: nothing can be signed or shown afterwards', async () => {
  const s = newKey();
  assert.ok(s.open);
  s.disconnect();
  assert.equal(s.open, false);
  assert.throws(() => s.address, /Disconnected/);
  assert.throws(() => s.backupText(), /Disconnected/);
  await assert.rejects(s.signWalletProof({ note: 'x' }), /Disconnected/);
  await assert.rejects(s.transactionSigner().signTransaction({}), /Disconnected/);
  s.disconnect(); // twice is fine
});

test('disconnect overwrites the key bytes with zeros', () => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const signer = new Signer({ privateKey: bytes });
  const s = openKey(signer.getPrivateKey('wif'));
  // Reach the signer the way only this test can: through a session made around a known signer.
  const known = new (s.constructor)(signer);
  known.disconnect();
  assert.ok(bytes.every((b) => b === 0), 'the private key bytes are now zero');
  assert.equal(signer.privateKey, null);
});

test('newKey makes a different valid key each time; the backup opens the same wallet again', () => {
  const a = newKey();
  const b = newKey();
  assert.notEqual(a.address, b.address);
  const text = a.backupText(new Date('2026-12-08T00:00:00Z'));
  assert.match(text, /Saved: 2026-12-08/);
  assert.match(text, /NEVER share this/);
  assert.equal(openKey(text).address, a.address);
  assert.throws(() => newKey(() => new Uint8Array(32)), /could not make a random key/, 'all-zero randomness is refused');
});

test('a wallet proof is signed only as a proof message, and checks out', async () => {
  const s = newKey();
  const { message, signature } = await s.signWalletProof({ note: 'for the giveaway', challenge: 'abcdEFGH', date: new Date('2026-12-08T10:00:00Z') });
  const read = readProofMessage(message);
  assert.equal(read.address, s.address);
  assert.equal(read.challenge, 'abcdEFGH');
  assert.equal(await signerOf(message, signature), s.address);
  await assert.rejects(s.signWalletProof({ challenge: 'bad' }), /challenge code/);
});

test('idleTimer fires once after the quiet time, poke restarts it, stop cancels it', () => {
  const timers = [];
  const setTimer = (fn, ms) => timers.push({ fn, ms, live: true }) - 1;
  const clearTimer = (h) => { timers[h].live = false; };
  let fired = 0;
  const t = idleTimer({ ms: 1000, onIdle: () => { fired += 1; }, setTimer, clearTimer });
  assert.equal(timers.length, 1);
  t.poke();
  assert.equal(timers[0].live, false);
  assert.equal(timers[1].ms, 1000);
  timers[1].fn();
  assert.equal(fired, 1);
  t.poke();
  t.stop();
  assert.equal(timers[2].live, false);
  timers[2].fn(); // a timer that fires late after stop does nothing
  assert.equal(fired, 1);
});

test('networkOf and toRaw', () => {
  assert.equal(networkOf(MAINNET_CHAIN_ID), 'mainnet');
  assert.equal(networkOf(TEST_CHAIN), 'test');
  assert.throws(() => networkOf(''), /did not say/);
  assert.equal(toRaw('12.5', 8), 1_250_000_000n);
  assert.equal(toRaw('1,000', 0), 1000n);
  assert.throws(() => toRaw('0', 8), /more than 0/);
  assert.throws(() => toRaw('1.123456789', 8), /only 8 decimal/);
  assert.throws(() => toRaw('-1', 8), /Type an amount/);
  assert.throws(() => toRaw('1e5', 8), /Type an amount/);
  assert.throws(() => toRaw('184467440737.09551616', 8), /too large/);
});

test('prepareSend signs nothing and sends nothing until send() is called', async () => {
  const s = newKey();
  const to = newKey().address;
  const node = fakeNode();
  const p = await prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to, raw: 150_000_000n, memo: 'lunch' });
  assert.equal(node.sent.length, 0, 'no dry run, no send');
  assert.deepEqual(p.transaction.signatures, []);
  assert.equal(p.network, 'test');
  assert.equal(p.rcLimit, 500000000n);
  assert.equal(p.transaction.header.payer, s.address);
  assert.equal(p.transaction.operations.length, 1);
  const args = await tokenSerializer.deserialize(p.transaction.operations[0].call_contract.args, 'token.transfer_args');
  assert.deepEqual({ from: args.from, to: args.to, value: String(args.value), memo: args.memo }, { from: s.address, to, value: '150000000', memo: 'lunch' });

  const r = await p.send();
  assert.equal(node.sent.length, 1);
  assert.equal(node.sent[0].broadcast, true);
  const tx = node.sent[0].transaction;
  assert.equal(tx.id, p.transaction.id, 'the transaction sent is the one shown');
  assert.equal(tx.signatures.length, 1);
  // The signature is by this key, over this transaction id.
  const recovered = Signer.recoverAddress(utils.toUint8Array(tx.id.slice(6)), utils.decodeBase64url(tx.signatures[0]));
  assert.equal(recovered, s.address);
  assert.equal(r.transactionId, tx.id);
  assert.equal(r.blockNumber, 7);
  await assert.rejects(p.send(), /already went out/);
});

test('prepareSend refuses bad input and an account with no Mana, before anything is signed', async () => {
  const s = newKey();
  const node = fakeNode();
  await assert.rejects(prepareSend({ provider: node, session: s, token: 'nope', to: newKey().address, raw: 1n }), /Pick a token/);
  await assert.rejects(prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to: 'bad', raw: 1n }), /not a Koinos address/);
  await assert.rejects(prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to: s.address, raw: 1n }), /your own wallet/);
  await assert.rejects(prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to: newKey().address, raw: 0n }), /more than 0/);
  await assert.rejects(prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to: newKey().address, raw: 1n, memo: 'x'.repeat(141) }), /at most 140/);
  await assert.rejects(prepareSend({ provider: fakeNode({ rc: '0' }), session: s, token: KOIN_MAINNET, to: newKey().address, raw: 1n }), /no Mana/);
  assert.equal(node.sent.length, 0);
});

test('a send after disconnect signs nothing', async () => {
  const s = newKey();
  const node = fakeNode();
  const p = await prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to: newKey().address, raw: 5n });
  s.disconnect();
  await assert.rejects(p.send(), /Disconnected/);
  assert.equal(node.sent.length, 0);
});

test('prepareSend sees mainnet as mainnet', async () => {
  const s = newKey();
  const p = await prepareSend({ provider: fakeNode({ chainId: MAINNET_CHAIN_ID }), session: s, token: KOIN_MAINNET, to: newKey().address, raw: 5n });
  assert.equal(p.network, 'mainnet');
  assert.equal(p.transaction.header.chain_id, MAINNET_CHAIN_ID);
  // nothing was sent: this test never calls send()
});
