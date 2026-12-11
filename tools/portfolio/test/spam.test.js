// Spam token filter (item 141): which tokens are junk, the split, the "Not junk" list, and wallet history entries.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isSpamItem, readNotSpam, spamReasons, splitSpam, writeNotSpam } from '../src/spam.js';

const A = '1BRmrUgtSQVUggoeE9weG4f7nidyydnYfQ';
const B = '1DdERbxQte8XCwLQT8KVDyq1NJo5EGhpdg';
const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
const tok = (extra) => ({ address: A, symbol: 'ABC', name: 'Abc token', check: { status: 'unknown' }, ...extra });

test('junk: scam reports, copies, web addresses and bait words; never a verified token or KOIN', () => {
  assert.deepEqual(spamReasons(tok()), []);
  assert.deepEqual(spamReasons(tok(), { reports: new Map([[A, {}]]) }).map((r) => r.id), ['reported']);
  assert.deepEqual(spamReasons(tok({ check: { status: 'lookalike', real: { symbol: 'KOIN' } } })).map((r) => r.text), ['It copies the name of KOIN.']);
  for (const name of ['Visit koinfree.xyz', 'https://x.io', 'www.bonus', 't.me/claimnow', 'go to drop-koin.com now']) assert.ok(spamReasons(tok({ name })).some((r) => r.id === 'link'), name);
  for (const name of ['Claim your reward', 'FREE KOIN', 'Airdrop pass', 'Redeem now']) assert.ok(spamReasons(tok({ name })).some((r) => r.id === 'bait'), name);
  for (const name of ['Koinos Freedom Fund', 'Clay token', 'Network.Name']) assert.deepEqual(spamReasons(tok({ name })), [], name);
  assert.deepEqual(spamReasons(tok({ name: 'Claim', tier: 'verified' })), []);
  assert.deepEqual(spamReasons(tok({ name: 'Claim', check: { status: 'verified' } })), []);
  assert.deepEqual(spamReasons(tok({ address: KOIN, name: 'free' })), []);
});

test('split: junk hidden unless the person kept it; the list survives bad storage', () => {
  const rows = [tok({ address: A, name: 'Claim now' }), tok({ address: B })];
  const { shown, hidden } = splitSpam(rows);
  assert.deepEqual([shown.map((r) => r.address), hidden.map((r) => r.address)], [[B], [A]]);
  assert.equal(hidden[0].spam[0].id, 'bait');
  assert.equal(splitSpam(rows, { notSpam: new Set([A]) }).hidden.length, 0);
  assert.deepEqual([...readNotSpam(writeNotSpam(new Set([A, B])))], [A, B]);
  assert.deepEqual([...readNotSpam('["nope", 5, "' + A + '"]')], [A]);
  assert.deepEqual([...readNotSpam('{bad')], []);
  assert.deepEqual([...readNotSpam(null)], []);
});

test('wallet history: only entries where junk is all that arrived', () => {
  const junk = { address: A, symbol: 'CLAIM', name: 'claim at x.xyz', check: { status: 'unknown' } };
  const good = { address: KOIN, symbol: 'KOIN', check: { status: 'verified' } };
  assert.equal(isSpamItem({ moves: [{ direction: 'in', token: junk }] }), true);
  assert.equal(isSpamItem({ moves: [{ direction: 'in', token: junk }, { direction: 'in', token: good }] }), false);
  assert.equal(isSpamItem({ moves: [{ direction: 'in', token: junk }, { direction: 'out', token: good }] }), false, 'a buy is the person\'s own');
  assert.equal(isSpamItem({ moves: [{ direction: 'out', token: junk }] }), false);
  assert.equal(isSpamItem({ moves: [] }), false);
  assert.equal(isSpamItem({ moves: [{ direction: 'in', token: junk }] }, { notSpam: new Set([A]) }), false);
});
