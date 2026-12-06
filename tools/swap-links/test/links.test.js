import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SITE, TOKENS, cleanAmount, embedSnippet, embedUrl, findToken, linkSnippet, swapLink } from '../src/links.js';

test('every token is on this site\'s verified token list with the same address, KOIN first', () => {
  const list = JSON.parse(readFileSync(new URL('../../../site/token-list/mainnet.json', import.meta.url), 'utf8'));
  const tokens = list.tokens ?? list;
  assert.equal(TOKENS[0].symbol, 'KOIN');
  for (const t of TOKENS) {
    const hit = tokens.find((x) => x.address === t.address);
    assert.ok(hit, t.symbol);
    assert.equal(hit.symbol.toLowerCase(), t.symbol.toLowerCase());
  }
  assert.equal(new Set(TOKENS.map((t) => t.address)).size, TOKENS.length);
});

test('tokens are found by symbol or address, any letter case; anything else is not', () => {
  assert.equal(findToken('koin').symbol, 'KOIN');
  assert.equal(findToken(' VUSDT ').symbol, 'vUSDT');
  assert.equal(findToken('12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh').symbol, 'vUSDT');
  for (const x of ['', null, 'KOlN', 'x'.repeat(70), '1111111111111111111111111111111111']) assert.equal(findToken(x), null, String(x));
});

test('amounts: plain numbers only, at most 8 decimals, tidied', () => {
  assert.equal(cleanAmount(''), '');
  assert.equal(cleanAmount(' 10 '), '10');
  assert.equal(cleanAmount('007.50'), '7.5');
  assert.equal(cleanAmount('2.00000001'), '2.00000001');
  for (const bad of ['-1', '1e5', '1,5', '0', '0.000', '1.123456789', 'abc', '1.', '.5', '1 2', '10000000000000000']) {
    assert.throws(() => cleanAmount(bad), /amount/, bad);
  }
});

test('the swap link goes to A Few Pools\' swap page with token addresses', () => {
  const href = swapLink({ from: 'KOIN', to: 'vUSDT', amount: '10' });
  assert.equal(href, 'https://afewpools.com/swap.html?from=19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK&to=12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh&amount=10');
  assert.equal(new URL(href).origin, new URL(SITE).origin);
  assert.doesNotMatch(swapLink({ from: 'KOIN', to: 'UP' }), /amount/);
  assert.match(swapLink({ from: 'KOIN', to: 'UP', ref: 'book' }), /&ref=book$/);
  assert.throws(() => swapLink({ from: 'KOIN', to: 'UP', ref: 'a&b=c' }), /ref/);
  assert.throws(() => swapLink({ from: 'KOIN', to: 'KOIN' }), /two different/);
  assert.throws(() => swapLink({ from: 'FAKE', to: 'KOIN' }), /you pay/);
  assert.throws(() => swapLink({ from: 'KOIN', to: 'FAKE' }), /you get/);
});

test('the swap box snippet is a frame of A Few Pools\' box, escaped, sandboxed, and nothing else', () => {
  assert.equal(embedUrl({ from: 'KOIN', to: 'vUSDC', amount: '5', theme: 'light' }),
    'https://afewpools.com/embed.html?from=19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK&to=1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj&amount=5&theme=light');
  assert.doesNotMatch(embedUrl({ from: 'KOIN', to: 'vUSDC', theme: 'evil' }), /theme/);
  const s = embedSnippet({ from: 'KOIN', to: 'vUSDC', amount: '5' });
  assert.match(s, /^<iframe src="https:\/\/afewpools\.com\/embed\.html\?from=19GY[^"]*&amp;to=1N8i[^"]*&amp;amount=5" title="Swap on A Few Pools"/);
  assert.match(s, /sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox"/);
  assert.doesNotMatch(s, /allow-top-navigation|allow-forms|<script/);
  assert.equal((s.match(/</g) ?? []).length, 2, 'one iframe tag, opened and closed');
  const a = linkSnippet({ from: 'VHP', to: 'KOIN' });
  assert.match(a, /^<a href="https:\/\/afewpools\.com\/swap\.html\?from=12Y5[^"]*&amp;to=19GY[^"]*" target="_blank" rel="noopener">Swap VHP for KOIN on A Few Pools<\/a>$/);
});
