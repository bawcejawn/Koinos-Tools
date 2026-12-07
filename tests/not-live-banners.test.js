// UX review fixes 1 and 2: path 7 must not land on an escrow that is not on mainnet,
// and the not-live tools say so before anyone presses a button.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(p, 'utf8');

test('home "pay someone" goes to a tool that works, and says escrow is not on mainnet', () => {
  const home = read('site/index.html');
  assert.match(home, /href="\.\/pay-links\/"/);
  assert.doesNotMatch(home, /href="\.\/escrow\/"/);
  assert.match(home, /not on mainnet yet/);
  assert.match(home, /afewpools\.com\/escrow\.html/);
});

test('escrow, claims, airdrop and gift links say not live before the tool, with no internal note', () => {
  const escrow = read('site/escrow/index.html');
  assert.ok(escrow.indexOf('Not live on Koinos mainnet yet') < escrow.indexOf('id="afp-link"'));
  assert.doesNotMatch(escrow, /Carl does it once/);
  const claims = read('site/airdrop-claims/index.html');
  assert.ok(claims.indexOf('Not live on Koinos mainnet yet') < claims.indexOf('<h2>How to use it</h2>'));
  const airdrop = read('site/airdrop/index.html');
  assert.match(airdrop, /Let people claim them \(not live on mainnet yet\)/);
  assert.match(airdrop, /Sending now works on mainnet/);
  const gifts = read('site/gift-links/index.html');
  assert.ok(gifts.indexOf('Gift links are not live on Koinos mainnet yet') < gifts.indexOf('id="make"'));
});
