// Get KOIN safely: the routes, the traps and the address check.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CHECKED, KOIN, OLD_KOIN, ROUTES, TRAPS, VKOIN_ETH, checkAddress } from '../src/get-koin.js';

const root = new URL('../../../', import.meta.url);
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const sameNames = read('site/token-list/same-names.json');
const tokenList = read('site/token-list/mainnet.json');
const tools = read('site/tools.json');
const live = new Set((tools.tools ?? tools).filter((t) => t.status === 'live').map((t) => t.page));

test('the fixed addresses match this site\'s checked lists', () => {
  const koin = tokenList.tokens.find((t) => t.symbol === 'KOIN');
  assert.equal(koin.address, KOIN);
  assert.equal(koin.otherChains.find((c) => c.symbol === 'vKOIN').address, VKOIN_ETH);
  const look = sameNames.names.find((n) => n.look === 'koin');
  assert.equal(look.verified, KOIN);
  assert.ok(look.tokens.includes(OLD_KOIN));
  assert.match(CHECKED, /^\d{4}-\d{2}-\d{2}$/);
});

test('five ways in and five traps, each in plain words; links go to live tools, A Few Pools or a page that backs up a warning', () => {
  assert.deepEqual(ROUTES.map((r) => r.id), ['wallet', 'exchange', 'ethereum', 'koinos', 'friend']);
  assert.equal(TRAPS.length, 5);
  for (const r of ROUTES) {
    assert.ok(r.icon && r.title && r.steps.length >= 3 && r.steps.length <= 5, r.id);
    for (const s of r.steps) {
      assert.ok(s.text.length > 10 && s.text.length < 220, s.text);
      if (!s.link) continue;
      assert.ok(s.label, s.link);
      if (s.link.startsWith('../')) assert.ok(live.has(s.link.split('/')[1]), `${s.link} is a live page`);
      else assert.match(s.link, /^https:\/\/(afewpools\.com\/|koinos\.io\/get-koin$|www\.coingecko\.com\/en\/coins\/koinos$)/);
    }
  }
  for (const t of TRAPS) assert.ok(t.icon && t.trap && t.instead);
  // never asks for a seed; says the opposite
  const all = JSON.stringify([ROUTES, TRAPS]);
  assert.match(all, /never asks for your seed phrase|nobody, not even support, ever needs it/i);
  assert.doesNotMatch(all, /\b(earn|profit|moon|guaranteed)\b/i);
});

test('nobody is sent to the hacked bridge, and vKOIN is never called good (December 2026)', async () => {
  const eth = ROUTES.find((r) => r.id === 'ethereum');
  assert.match(eth.stop, /no safe way/);
  assert.match(eth.steps[0].text, /hacked on December 10, 2026.*paused since December 12\. Do not use it/);
  assert.match(eth.steps[1].text, /Do not buy vKOIN/);
  const all = JSON.stringify([ROUTES, TRAPS]);
  assert.doesNotMatch(all, /vortexbridge\.io|connect your Ethereum wallet|Bridge to your/i);
  assert.match((await checkAddress(VKOIN_ETH)).says, /Do not buy it.*paused/);
  assert.deepEqual(ROUTES.filter((r) => r.stop).map((r) => r.id), ['ethereum']);
});

test('checkAddress: the real KOIN, the old KOIN and a token borrowing the name', async () => {
  assert.equal((await checkAddress(KOIN, sameNames)).kind, 'real-koin');
  assert.equal((await checkAddress(` ${OLD_KOIN} `, sameNames)).kind, 'old-koin');
  // even without the list, the old KOIN is caught
  assert.equal((await checkAddress(OLD_KOIN, null)).kind, 'old-koin');
  const fake = tokenList.tokens.find((t) => t.symbol === 'KAN').address; // a real address, put in a pretend list
  assert.equal((await checkAddress(fake, null)).kind, 'koinos');
  {
    const r = await checkAddress(fake, { names: [{ look: 'koin', symbols: ['KOIN'], tokens: [fake, KOIN] }] });
    assert.equal(r.kind, 'fake-koin');
    assert.match(r.says, new RegExp(KOIN));
    const v = await checkAddress(fake, { names: [{ look: 'vkoin', symbols: ['vKOIN'], tokens: [fake] }] });
    assert.equal(v.kind, 'fake-koin');
    // a token in another name group is just an address
    assert.equal((await checkAddress(fake, { names: [{ look: 'test', symbols: ['TEST'], tokens: [fake] }] })).kind, 'koinos');
  }
  // a damaged list never breaks the check
  assert.equal((await checkAddress(KOIN, { names: 'x' })).kind, 'real-koin');
  assert.equal((await checkAddress(KOIN, { names: [null, { tokens: 'x' }] })).kind, 'real-koin');
});

test('checkAddress: a good Koinos address, a typo, Ethereum addresses and nonsense', async () => {
  // a real address on the list that is not KOIN
  const other = tokenList.tokens.find((t) => t.symbol === 'VHP').address;
  assert.equal((await checkAddress(other, sameNames)).kind, 'koinos');
  const typo = `${KOIN.slice(0, -1)}J`;
  assert.equal((await checkAddress(typo, sameNames)).kind, 'typo');
  assert.equal((await checkAddress(VKOIN_ETH.toLowerCase())).kind, 'vkoin-eth');
  assert.equal((await checkAddress(VKOIN_ETH)).kind, 'vkoin-eth');
  assert.equal((await checkAddress(`0x${'1'.repeat(40)}`)).kind, 'ethereum');
  for (const bad of ['hello', '0x123', '0OIl', `${KOIN}${KOIN}`]) assert.equal((await checkAddress(bad)).kind, 'not', bad);
  assert.equal((await checkAddress('')).kind, 'empty');
  assert.equal((await checkAddress(null)).kind, 'empty');
});
