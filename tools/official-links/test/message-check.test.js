// Is this message a scam? (item 160): scam signs and every link checked, any kind of scam.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkMessage, findLinks, SIGNS, MAX_MESSAGE, MAX_LINKS } from '../src/message-check.js';

const directory = JSON.parse(readFileSync(new URL('../../../site/official-links/links.json', import.meta.url), 'utf8'));
const ids = (r) => r.signs.map((s) => s.id);

test('a fake wallet support message: secret, support and rush signs, danger', () => {
  const r = checkMessage('URGENT: your wallet is suspended. Support team here. Verify your wallet at wallet-sync.app within 24 hours and enter your 12 words.', directory);
  assert.equal(r.level, 'danger');
  assert.deepEqual(ids(r), ['secret', 'support', 'urgent']);
  assert.deepEqual(r.links.map((l) => l.link), ['wallet-sync.app']);
});

test('a fake airdrop link is caught by the official list', () => {
  const r = checkMessage('Congratulations! Claim now: https://k0indx.com/airdrop.', directory);
  assert.equal(r.level, 'danger');
  assert.ok(ids(r).includes('prize'));
  assert.equal(r.links[0].link, 'https://k0indx.com/airdrop');
  assert.equal(r.links[0].level, 'danger');
});

test('everyday scams with no crypto at all', () => {
  assert.deepEqual(ids(checkMessage('Your parcel delivery failed. Reschedule: bit.ly/x1', directory)), ['everyday', 'shortener']);
  assert.deepEqual(ids(checkMessage('Hi Mum, this is my new number. Can you help?', directory)), ['everyday']);
  assert.ok(ids(checkMessage('Buy 3 Apple gift cards and send me the codes', directory)).includes('pay'));
  assert.ok(ids(checkMessage('Install AnyDesk so I can fix it', directory)).includes('remote'));
  assert.ok(ids(checkMessage('Send 1,000 KOIN and receive 2x back', directory)).includes('pay'));
  assert.ok(ids(checkMessage('DM me on telegram for the presale', directory)).includes('move'));
});

test('a plain message has no signs, and a real site stays real', () => {
  assert.deepEqual(checkMessage('See you at 7 for pizza. The Wi-Fi password is on the fridge.', directory), { level: 'none', signs: [], links: [] });
  const r = checkMessage('The pools are on https://afewpools.com', directory);
  assert.equal(r.level, 'none');
  assert.equal(r.links[0].level, 'official');
});

test('look-alike letters are folded before matching (NFKC)', () => {
  assert.ok(ids(checkMessage('Enter your ｓｅｅｄ phrase', directory)).includes('secret'));
});

test('links: found with or without https, trailing punctuation dropped, no repeats, at most 20', () => {
  assert.deepEqual(findLinks('Go to https://a.com/x). Or b-c.io/claim! Again https://a.com/x'), ['https://a.com/x', 'b-c.io/claim']);
  assert.equal(findLinks(Array.from({ length: 30 }, (_, i) => `s${i}.com`).join(' ')).length, MAX_LINKS);
  assert.deepEqual(findLinks('no links, e.g. version 1.2 or a.b'), []);
});

test('empty and too long messages get plain words', () => {
  assert.throws(() => checkMessage('   ', directory), /Paste the message/);
  assert.throws(() => checkMessage('x'.repeat(MAX_MESSAGE + 1), directory), /longer than 5,000/);
});

test('every sign has a title and a reason; the page part shows text only and opens nothing', () => {
  for (const s of SIGNS) assert.ok(s.title && s.why && ['danger', 'warning'].includes(s.level), s.id);
  const part = readFileSync(new URL('../../../site/official-links/message.js', import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
  assert.doesNotMatch(part, /innerHTML|insertAdjacentHTML|localStorage|sessionStorage|window\.open|location\s*=|href/);
  assert.doesNotMatch(part, /fetch\(/);
});

test('a reported Koinos address inside a message is as bad as a fake link', () => {
  const bad = '1AFMFjbSzpnK58xbwt6cyAnhLF77qm5FeC';
  const reports = new Map([[bad, { kind: 'wallet', target: bad, reason: 'drainer', issue: 3 }]]);
  const r = checkMessage(`Hello, please use ${bad}. Thanks`, directory, reports);
  assert.equal(r.level, 'danger');
  assert.equal(r.links[0].link, bad);
  assert.match(r.links[0].text, /Reported as a scam[\s\S]*Do not send to it/);
  assert.equal(checkMessage('Hello, use 19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK. Thanks', directory, reports).level, 'none');
});
