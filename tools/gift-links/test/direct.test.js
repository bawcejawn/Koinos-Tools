// Gifts that just arrive: one transfer with the memo "gift:<note>". Pure parts only here (no chain);
// sendGift and giftsReceived run on a real local chain in e2e/gift-links.e2e.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Contract, utils } from 'koilib';
import { GIFT_MEMO, NOTE_MAX, checkGift, giftMemo, giftsIn, readGiftMemo } from '../src/direct.js';
import { giftTransfer } from '../../wallet-history/src/history.js';
import { verifyPayTransaction, buildPayOperation } from '../../pay-links/src/pay.js';

const A = '1LXnQCrRzoQQ2LQAAimXcyvf7T2GrEVd1M';
const B = '1Gbx6j74T9RCNp7SZPsHTKvgQihWyfweoX';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const transferArgs = async (args) => (await new Contract({ id: KOIN, abi: utils.tokenAbi }).functions.transfer(args, { onlyOperation: true })).operation.call_contract.args;

test('the gift memo: "gift:" and the note as one plain line, at most 100 characters', () => {
  assert.equal(GIFT_MEMO, 'gift:');
  assert.equal(giftMemo('  Happy\nbirthday  '), 'gift:Happy birthday');
  assert.equal(giftMemo('a‮b​c'), 'gift:a b c');
  assert.equal(giftMemo(''), 'gift:');
  assert.equal(giftMemo('x'.repeat(300)).length, GIFT_MEMO.length + NOTE_MAX);
  assert.equal(readGiftMemo('gift:hi'), 'hi');
  assert.equal(readGiftMemo('gift:'), '');
  assert.equal(readGiftMemo('pay:abc'), null);
  assert.equal(readGiftMemo(undefined), null);
});

test('checkGift refuses what would go wrong, in plain words', () => {
  const good = { token: KOIN, from: A, to: B, raw: 5n, note: 'hi' };
  assert.deepEqual(checkGift(good), { token: KOIN, from: A, to: B, raw: 5n, memo: 'gift:hi' });
  assert.throws(() => checkGift({ ...good, to: A }), /your own wallet/);
  assert.throws(() => checkGift({ ...good, to: KOIN }), /token's own address/);
  assert.throws(() => checkGift({ ...good, raw: 0n }), /more than 0/);
  assert.throws(() => checkGift({ ...good, raw: 2n ** 64n }), /more than 0/);
  assert.throws(() => checkGift({ ...good, to: 'nope' }), /who gets the gift/);
  assert.throws(() => checkGift({ ...good, token: '' }), /Pick the token/);
  assert.throws(() => checkGift({ ...good, note: 'x'.repeat(NOTE_MAX + 1) }), /at most 100/);
  const bytes = utils.decodeBase58(B);
  bytes[5] ^= 1;
  assert.throws(() => checkGift({ ...good, to: utils.encodeBase58(bytes) }), /typo/);
});

test('the transfer is built with the gift memo, and a wallet that changes the memo is caught', async () => {
  const target = checkGift({ token: KOIN, from: A, to: B, raw: 7n, note: 'hi' });
  const op = await buildPayOperation(target);
  const tx = { header: { payer: A }, operations: [op] };
  await verifyPayTransaction(tx, target);
  const other = await buildPayOperation({ ...target, memo: 'gift:other' });
  await assert.rejects(verifyPayTransaction({ header: { payer: A }, operations: [other] }, target), /another memo/);
  const pay = await buildPayOperation({ ...target, memo: undefined, id: 'abcdefghijkm' });
  await assert.rejects(verifyPayTransaction({ header: { payer: A }, operations: [pay] }, target), /another memo/);
});

test('giftsIn counts what arrived, only for gift memos to that address, never a failed transaction', async () => {
  const args = await transferArgs({ from: A, to: B, value: '500', memo: 'gift:Happy birthday' });
  const payArgs = await transferArgs({ from: A, to: B, value: '9', memo: 'pay:abcdefghijkm' });
  const evData = (from, to, value) => utils.encodeBase64url(new Uint8Array([0x0a, 25, ...utils.decodeBase58(from), 0x12, 25, ...utils.decodeBase58(to), 0x18, ...varint(value)]));
  const item = {
    kind: 'tx', id: '0x1220aa', reverted: false,
    operations: [{ kind: 'call', contract: KOIN, entryPoint: 0x27f576ca, args }, { kind: 'call', contract: KOIN, entryPoint: 0x27f576ca, args: payArgs }],
    events: [{ source: KOIN, name: 'koinos.contracts.token.transfer_event', data: evData(A, B, 500) }, { source: KOIN, name: 'koinos.contracts.token.transfer_event', data: evData(A, B, 9) }],
  };
  assert.deepEqual(giftsIn(item, B), [{ txId: '0x1220aa', token: KOIN, from: A, sent: 500n, arrived: 500n, note: 'Happy birthday' }]);
  assert.deepEqual(giftsIn(item, A), []);
  assert.deepEqual(giftsIn({ ...item, reverted: true }, B), []);
  // a token that delivers nothing (no transfer event) gives no gift
  assert.deepEqual(giftsIn({ ...item, events: [] }, B), []);
  // wallet history reads the same memo
  assert.deepEqual(giftTransfer(item.operations[0]), { from: A, to: B, note: 'Happy birthday' });
  assert.equal(giftTransfer(item.operations[1]), null);
});

function varint(n) {
  const out = [];
  let v = BigInt(n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return out;
}

test('the page sends a gift straight to a wallet by default; gift links are the fold for friends with no wallet', () => {
  const page = readFileSync(new URL('../../../site/gift-links/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../../../site/gift-links/app.js', import.meta.url), 'utf8');
  assert.ok(page.indexOf('id="send"') < page.indexOf('id="link-gift"'), 'Send a gift comes first');
  assert.match(page, /<details id="link-gift"[^>]*>\s*<summary>Friend has no wallet yet\? Send a gift link instead<\/summary>/);
  assert.match(page, /<li>Nothing to claim<\/li>/);
  assert.match(app, /await sendGift\(\{/);
  assert.match(app, /signer: kondorSigner\(g\.from, g\.token\), from: g\.from/);
  assert.match(app, /if \(state\.connected !== g\.from\) \{/, 'the wallet shown in the box is the one that sends');
  assert.match(app, /Once sent, it cannot be taken back\. Check the address\./);
  assert.match(app, /if \(e\?\.unconfirmed \|\| step === 'confirm'\) hidePreview\(\);/, 'a lost answer never leaves the Send button for a second gift');
  assert.match(app, /Not a verified token \(\$\{g\.token\}\): it may be fake or worthless\. Never follow links in its note\./);
  assert.match(app, /const symbol = m \? cleanNote\(m\.symbol, PAY_LIMITS\.symbol\)/);
  assert.match(page, /id="send-danger-ok"/);
  assert.ok(app.indexOf("$('send-preview').hidden = false") > app.indexOf('checkGift('), 'the check box shows only after the gift is checked');
});

test('wallet history says "Gift of … from …" and shows the note as text', async () => {
  const { describe, makeContext } = await import('../../wallet-history/src/history.js');
  const args = await transferArgs({ from: A, to: B, value: '2000000000', memo: 'gift:Happy <b>birthday</b>' });
  const data = utils.encodeBase64url(new Uint8Array([0x0a, 25, ...utils.decodeBase58(A), 0x12, 25, ...utils.decodeBase58(B), 0x18, ...varint(2000000000)]));
  const item = { kind: 'tx', id: '0x1220bb', payer: A, payee: null, reverted: false, rcUsed: 1n, operations: [{ kind: 'call', contract: KOIN, entryPoint: 0x27f576ca, args }], events: [{ source: KOIN, name: 'koinos.contracts.token.transfer_event', data, impacted: [] }] };
  const got = await describe(item, B, makeContext());
  assert.match(got.title, /^🎁 Gift of .+ from 1LXnQ/);
  assert.ok(got.tags.includes('gift'));
  assert.equal(got.lines[0], 'Note: “Happy <b>birthday</b>”');
  const sent = await describe(item, A, makeContext());
  assert.match(sent.title, /^🎁 Sent a gift of .+ to 1Gbx6/);
});

test('history calls it a gift only when that token really moved between the same two wallets', async () => {
  const { describe, makeContext } = await import('../../wallet-history/src/history.js');
  const other = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
  // 1 unit of real KOIN moves A -> B, while ANOTHER contract's transfer call carries a gift memo
  const fakeToken = A; // any address that is not KOIN works as "another contract"
  const giftArgs = await transferArgs({ from: A, to: B, value: '1000', memo: 'gift:Claim your bonus at evil.example' });
  const data = utils.encodeBase64url(new Uint8Array([0x0a, 25, ...utils.decodeBase58(A), 0x12, 25, ...utils.decodeBase58(B), 0x18, 1]));
  const item = { kind: 'tx', id: '0x1220cc', payer: A, payee: null, reverted: false, rcUsed: 1n,
    operations: [{ kind: 'call', contract: fakeToken, entryPoint: 0x27f576ca, args: giftArgs }],
    events: [{ source: other, name: 'koinos.contracts.token.transfer_event', data, impacted: [] }] };
  const got = await describe(item, B, makeContext());
  assert.ok(!got.tags.includes('gift'));
  assert.doesNotMatch(got.title, /Gift/);
  assert.ok(!got.lines.some((l) => /evil/.test(l)));
});
