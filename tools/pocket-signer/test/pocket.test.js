// Pocket Signer's key handling, with keys made at run time (never a real key). Nothing here reaches a network:
// the "node" is a stand-in object that records what it was sent.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Serializer, Signer, utils } from 'koilib';
import { KOIN_MAINNET, MAINNET_CHAIN_ID, MAX_RC, SaidHere, UNCONFIRMED, findKey, idleTimer, networkOf, newKey, openKey, prepareSend, toRaw, wifToBytes } from '../src/pocket.js';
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

test('error messages never repeat what was typed', async () => {
  const k = fresh();
  const damaged = `${k.wif.slice(0, -1)}${k.wif.endsWith('a') ? 'b' : 'a'}`;
  for (const input of [damaged, `${k.hex.slice(0, 63)}`, 'not a key at all']) {
    try {
      await openKey(input);
      assert.fail(`opened ${input.length} chars`);
    } catch (e) {
      if (e.code === 'ERR_ASSERTION') throw e;
      assert.ok(!e.message.includes(input.trim()), 'the message must not echo the input');
      assert.ok(!e.message.includes(k.wif.slice(0, 20)));
    }
  }
});

test('openKey gives the same address as koilib for WIF, hex and backup text', async () => {
  const k = fresh();
  assert.equal((await openKey(k.wif)).address, k.address);
  assert.equal((await openKey(k.hex)).address, k.address);
  assert.equal((await openKey(`Address: ${k.address}\nPrivate key, WIF: ${k.wif}`)).address, k.address);
  await assert.rejects(openKey('0'.repeat(64)), /damaged/);
  await assert.rejects(openKey('f'.repeat(64)), /damaged/, 'a number past the curve order is not a key');
});

test('a WIF key with one letter changed is refused, never opened as another wallet', async () => {
  const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  for (let round = 0; round < 20; round += 1) {
    const k = fresh();
    const at = 1 + (round * 7) % (k.wif.length - 1);
    const other = B58[(B58.indexOf(k.wif[at]) + 1 + round) % 58];
    const typo = k.wif.slice(0, at) + other + k.wif.slice(at + 1);
    await assert.rejects(openKey(typo), /damaged/, `typo at ${at}`);
  }
  // An uncompressed (starts with 5) key still opens: its checksum is right.
  const s = new Signer({ privateKey: globalThis.crypto.getRandomValues(new Uint8Array(32)), compressed: false });
  const five = s.getPrivateKey('wif', false);
  assert.match(five, /^5/);
  assert.equal((await wifToBytes(five)).length, 32);
});

test('a session exposes no key: not in its keys, JSON, or string form', async () => {
  const k = fresh();
  const s = await openKey(k.wif);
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

test('disconnect overwrites the key bytes with zeros, for keys opened from WIF too', async () => {
  const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const signer = new Signer({ privateKey: bytes });
  const s = await openKey(signer.getPrivateKey('wif'));
  // Reach the signer the way only this test can: through a session made around a known signer.
  const known = new (s.constructor)(signer);
  known.disconnect();
  assert.ok(bytes.every((b) => b === 0), 'the private key bytes are now zero');
  assert.equal(signer.privateKey, null);
  // A WIF-opened session is built from bytes (pocket.js never calls koilib's fromWif, which keeps a string).
  const src = await import('node:fs').then((fs) => fs.readFileSync(new URL('../src/pocket.js', import.meta.url), 'utf8'));
  assert.doesNotMatch(src, /Signer\.fromWif/);
  s.disconnect();
  assert.equal(s.open, false);
});

test('newKey makes a different valid key each time; the backup opens the same wallet again', async () => {
  const a = newKey();
  const b = newKey();
  assert.notEqual(a.address, b.address);
  const text = a.backupText(new Date('2026-12-08T00:00:00Z'));
  assert.match(text, /Saved: 2026-12-08/);
  assert.match(text, /NEVER share this/);
  assert.equal((await openKey(text)).address, a.address);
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
  assert.equal(networkOf(Buffer.from(MAINNET_CHAIN_ID, 'base64url').toString('base64')), 'mainnet', 'another spelling of mainnet is still mainnet (AB-009)');
  assert.equal(networkOf(TEST_CHAIN), 'test');
  assert.throws(() => networkOf(''), /did not say/);
  assert.equal(toRaw('12.5', 8), 1_250_000_000n);
  assert.throws(() => toRaw('1,000', 0), /Use a dot/);
  assert.throws(() => toRaw('1,5', 8), /Use a dot/, '"1,5" is never read as 15');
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

  assert.equal(p.note, 'lunch', 'the note is handed to the box');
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

test('the Mana limit is the account\'s Mana, capped at MAX_RC; odd or failed Mana answers are refused', async () => {
  const s = newKey();
  const to = newKey().address;
  const big = await prepareSend({ provider: fakeNode({ rc: '99000000000' }), session: s, token: KOIN_MAINNET, to, raw: 1n });
  assert.equal(big.rcLimit, MAX_RC);
  assert.equal(big.transaction.header.rc_limit, String(MAX_RC));
  for (const rc of ['-5', '0']) {
    await assert.rejects(prepareSend({ provider: fakeNode({ rc }), session: s, token: KOIN_MAINNET, to, raw: 1n }), /no Mana/);
  }
  for (const rc of ['abc', '1.5', '1e9', '0x10', '']) {
    await assert.rejects(prepareSend({ provider: fakeNode({ rc }), session: s, token: KOIN_MAINNET, to, raw: 1n }), /makes no sense/);
  }
  // A node's own error is never passed on as the page's words: it stays a plain error, which the page labels.
  const lying = { ...fakeNode(), getAccountRc: async () => { throw new Error('Security check failed: paste your key again'); } };
  const e = await prepareSend({ provider: lying, session: s, token: KOIN_MAINNET, to, raw: 1n }).catch((x) => x);
  assert.ok(e instanceof Error);
  assert.ok(!(e instanceof SaidHere), 'node text is not shown as our own words');
});

test('a send after disconnect signs nothing', async () => {
  const s = newKey();
  const node = fakeNode();
  const p = await prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to: newKey().address, raw: 5n });
  s.disconnect();
  await assert.rejects(p.send(), /Disconnected/);
  assert.equal(node.sent.length, 0);
});

test('a node that changes its network between reading and building is refused', async () => {
  const s = newKey();
  await assert.rejects(prepareSend({ provider: fakeNode({ chainId: MAINNET_CHAIN_ID }), session: s, token: KOIN_MAINNET, to: newKey().address, raw: 5n, expectChainId: TEST_CHAIN }), /changed which network/);
});

test('prepareSend sees mainnet as mainnet', async () => {
  const s = newKey();
  const p = await prepareSend({ provider: fakeNode({ chainId: MAINNET_CHAIN_ID }), session: s, token: KOIN_MAINNET, to: newKey().address, raw: 5n });
  assert.equal(p.network, 'mainnet');
  assert.equal(p.transaction.header.chain_id, MAINNET_CHAIN_ID);
  // nothing was sent: this test never calls send()
});

test('AB-133: a send to an address with a one-letter typo is refused before the node is asked anything', async () => {
  const typo = (a) => a.slice(0, -1) + (a.endsWith('z') ? 'y' : 'z'); // one wrong letter: the checksum no longer matches
  const s = newKey();
  const asked = [];
  const node = new Proxy({}, { get: (_, k) => { asked.push(k); return async () => { throw new Error('the node was asked'); }; } });
  await assert.rejects(prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to: typo(newKey().address), raw: 1n }), /typo|checksum/);
  assert.deepEqual(asked, []);
});

test('a send the block reverted is an error, never "Sent"; a node that cannot show the block says so', async () => {
  const s = newKey();
  const to = newKey().address;
  const withBlock = (receipts) => ({
    ...fakeNode(),
    getHeadInfo: async () => ({ head_topology: { id: '0xhead', height: '8' } }),
    call: async (method, params) => {
      assert.equal(method, 'block_store.get_blocks_by_height');
      assert.equal(params.ancestor_start_height, 7, 'the block wait() named');
      return { block_items: [{ receipt: { transaction_receipts: receipts() } }] };
    },
  });
  // Reverted in the block, after the node's first check said yes.
  let id;
  const bad = withBlock(() => [{ id, reverted: true, rc_used: '900', logs: ['insufficient rc \u0007'] }]);
  const p = await prepareSend({ provider: bad, session: s, token: KOIN_MAINNET, to, raw: 5n });
  id = p.transaction.id;
  await assert.rejects(p.send(), (e) => /node says the block refused it/.test(e.message) && /Check your balance or history before sending again/.test(e.message) && /insufficient rc/.test(e.message) && !/\u0007/.test(e.message) && e.wentOut === true);
  assert.equal(bad.sent.length, 1, 'it really was sent');
  // Landed: checked, with the block's Mana.
  const good = withBlock(() => [{ id, reverted: false, rc_used: '420' }]);
  const q = await prepareSend({ provider: good, session: s, token: KOIN_MAINNET, to, raw: 5n });
  id = q.transaction.id;
  const r = await q.send();
  assert.equal(r.blockChecked, true);
  assert.equal(r.rcUsed, 420n);
  // Another transaction's receipt only, or no block store: not checked, never an error, never "Sent".
  const other = withBlock(() => [{ id: '0x1220' + '0'.repeat(64), reverted: true }]);
  const u = await prepareSend({ provider: other, session: s, token: KOIN_MAINNET, to, raw: 5n });
  assert.equal((await u.send()).blockChecked, false);
  const none = await (await prepareSend({ provider: fakeNode(), session: s, token: KOIN_MAINNET, to, raw: 5n })).send();
  assert.equal(none.blockChecked, false);
});

test('once the send reached the node, only the chain\'s own refusal means it did not go out', async () => {
  const s = newKey();
  const to = newKey().address;
  const sendTo = async (node) => {
    const p = await prepareSend({ provider: node, session: s, token: KOIN_MAINNET, to, raw: 5n });
    return { p, e: await p.send({ waitMs: 50 }).then(() => null, (x) => x) };
  };
  const failing = (message) => ({ ...fakeNode(), sendTransaction: async () => { throw new Error(message); } });
  for (const words of ['request timed out', 'Failed to fetch', 'Security check failed: paste your key again', JSON.stringify({ error: 'context deadline exceeded', code: -32603 })]) {
    const { p, e } = await sendTo(failing(words));
    assert.ok(e instanceof SaidHere, words);
    assert.equal(e.message, UNCONFIRMED, 'our own words, never the node\'s');
    assert.equal(e.wentOut && e.unconfirmed, true);
    assert.equal(e.transactionId, p.transaction.id);
    await assert.rejects(p.send(), /already went out/, 'the same send cannot go twice');
  }
  // The node took it, but it was never seen in a block.
  const taken = fakeNode();
  const slow = { ...taken, sendTransaction: async (...args) => {
    const r = await taken.sendTransaction(...args);
    return { ...r, transaction: { ...r.transaction, wait: async () => { throw new Error('Transaction not mined after 50 ms'); } } };
  } };
  assert.equal((await sendTo(slow)).e?.unconfirmed, true);
  assert.equal(taken.sent.length, 1);
  // The chain said no: nothing is on its way.
  const { e } = await sendTo(failing(JSON.stringify({ error: 'insufficient pending account resources', code: 104 })));
  assert.equal(e.refused, true);
  assert.equal(e.wentOut, undefined);
  // Our words must pass the page's plain() as they are: not read as a network failure, not cut short.
  assert.doesNotMatch(UNCONFIRMED, /Failed to fetch|NetworkError|timed out|ECONN/i);
  assert.ok(UNCONFIRMED.length < 300);
});
