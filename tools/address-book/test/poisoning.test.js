// Address poisoning alarm (item 69): look-alikes of your real contacts, found in your own history.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { base58Decode, base58Encode, bytesField, bytesToBase64url, concatBytes, uint64Field } from '../../kit/src/chain-read.js';
import { readEntry } from '../../wallet-history/src/history.js';
import { findPoisoning, scanForPoisoning, splitForShow, transfersOf } from '../src/poisoning.js';

const TOKEN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const ME = '1AFMFjbSzpnK58xbwt6cyAnhLF77qm5FeC';
const MOM = '1DWpSxntZbLU9HvGDPkSqdKrVvNRoUwAis';
const SHOP = '1PZcw756emuLZ5D2S9WuYxRGGjGGLu3Lir';

// An address that starts and ends like `real` with a different middle (what a scammer grinds for).
export function lookAlikeOf(real, salt = 1) {
  const chars = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  const mid = [...real.slice(4, -4)].map((c, i) => chars[(chars.indexOf(c) + salt + i) % chars.length]).join('');
  const fake = real.slice(0, 4) + mid + real.slice(-4);
  assert.equal(base58Encode(base58Decode(fake)), fake);
  return fake;
}
const FAKE_MOM = lookAlikeOf(MOM);

function transferEvent(from, to, value) {
  return bytesToBase64url(concatBytes(bytesField(1, base58Decode(from)), bytesField(2, base58Decode(to)), uint64Field(3, value)));
}
let seq = 100;
function entry(from, to, value, { reverted = false, name = 'koinos.contracts.token.transfer_event' } = {}) {
  seq -= 1;
  return {
    seq_num: String(seq),
    trx: {
      transaction: { id: `0x1220${String(seq).padStart(64, '0')}`, header: { payer: from }, operations: [] },
      receipt: { reverted, events: [{ source: TOKEN, name, data: transferEvent(from, to, value), impacted: [from, to] }] },
    },
  };
}
const items = (...entries) => entries.map(readEntry);

test('a tiny transfer from a look-alike of someone you pay is flagged', () => {
  const found = findPoisoning(ME, items(entry(FAKE_MOM, ME, 0n), entry(ME, MOM, 500000000n), entry(SHOP, ME, 10n)));
  assert.equal(found.length, 1);
  assert.deepEqual({ ...found[0] }, { fake: FAKE_MOM, real: MOM, realName: null, sentToFake: 0, received: 1, smallest: 0n, token: TOKEN, tx: found[0].tx });
});

test('a look-alike of an address-book entry is flagged even if you never sent to it, with its name', () => {
  const book = { entries: [{ address: MOM, label: 'Mom' }] };
  const found = findPoisoning(ME, items(entry(FAKE_MOM, ME, 1n), entry(FAKE_MOM, ME, 3n)), { book });
  assert.equal(found.length, 1);
  assert.equal(found[0].realName, 'Mom');
  assert.equal(found[0].received, 2);
  assert.equal(found[0].smallest, 1n);
});

test('if you already sent to the look-alike, it comes first; the one in the book is the real one', () => {
  const book = { entries: [{ address: MOM, label: 'Mom' }] };
  const other = lookAlikeOf(SHOP, 3);
  const found = findPoisoning(ME, items(entry(other, ME, 0n), entry(ME, SHOP, 1n), entry(ME, FAKE_MOM, 9n), entry(ME, MOM, 5n)), { book });
  assert.deepEqual(found.map((f) => [f.fake, f.sentToFake]), [[FAKE_MOM, 1], [other, 0]]);
});

test('two look-alikes you both sent to: the one you used more is the real one; a tie is shown once', () => {
  const more = findPoisoning(ME, items(entry(ME, MOM, 1n), entry(ME, MOM, 1n), entry(ME, FAKE_MOM, 1n)));
  assert.deepEqual(more.map((f) => [f.fake, f.real]), [[FAKE_MOM, MOM]]);
  const tie = findPoisoning(ME, items(entry(ME, MOM, 1n), entry(ME, FAKE_MOM, 1n)));
  assert.equal(tie.length, 1);
});

test('nothing to flag: no contacts, different addresses, reverted transfers, other people\'s transfers', () => {
  assert.deepEqual(findPoisoning(ME, items(entry(FAKE_MOM, ME, 0n))), []); // no real contact yet
  assert.deepEqual(findPoisoning(ME, items(entry(ME, MOM, 1n), entry(SHOP, ME, 1n))), []);
  assert.deepEqual(findPoisoning(ME, items(entry(ME, MOM, 1n), entry(FAKE_MOM, ME, 0n, { reverted: true }))), []);
  assert.deepEqual(findPoisoning(ME, items(entry(ME, MOM, 1n), entry(FAKE_MOM, SHOP, 0n))), []);
  assert.deepEqual(findPoisoning(ME, []), []);
  assert.deepEqual(findPoisoning(ME, undefined), []);
});

test('transfers are read from token events, whatever the token calls them', () => {
  const t = transfersOf(ME, items(entry(ME, MOM, 7n, { name: 'punks.transfer' }), entry(ME, MOM, 7n, { name: 'token.mint_event' })));
  assert.equal(t.length, 1);
  assert.equal(t[0].to, MOM);
});

test('splitForShow marks the matching ends and the middle that differs', () => {
  const p = splitForShow(FAKE_MOM, MOM);
  assert.equal(p.start + p.middle + p.end, FAKE_MOM);
  assert.equal(p.start, MOM.slice(0, p.start.length));
  assert.equal(p.end, MOM.slice(-p.end.length));
  assert.ok(p.start.length >= 4 && p.end.length >= 4);
  assert.deepEqual(splitForShow(MOM, MOM), { start: MOM, middle: '', end: '' });
});

test('scanForPoisoning reads pages of history (read only) until the end or the page limit', async () => {
  const pages = [
    { values: [entry(FAKE_MOM, ME, 0n), entry(ME, SHOP, 1n)] },
    { values: [entry(ME, MOM, 1n)] },
  ];
  const calls = [];
  const fetchFn = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    const result = pages[calls.length - 1] ?? { values: [] };
    return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result }));
  };
  const r = await scanForPoisoning('https://node.test', ME, { pageSize: 2, fetchFn });
  assert.equal(r.scanned, 3);
  assert.equal(r.complete, true);
  assert.deepEqual(r.found.map((f) => f.fake), [FAKE_MOM]);
  assert.ok(calls.every((c) => c.method === 'account_history.get_account_history'));
  assert.equal(calls[1].params.seq_num !== undefined, true);
  // Stops at the page limit and says it did not read everything.
  calls.length = 0;
  const big = { values: Array.from({ length: 2 }, () => entry(SHOP, ME, 1n)) };
  const capped = await scanForPoisoning('https://node.test', ME, { pageSize: 2, pages: 2, fetchFn: async () => new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: big })) });
  assert.equal(capped.complete, false);
  assert.equal(capped.scanned, 4);
});
