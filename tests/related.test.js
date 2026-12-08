// site/assets/related.js: links between the wallet pages, with the address filled in.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { WALLET_PAGES, relatedPages } from '../site/assets/related.js';

const A = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';

test('the other wallet pages, address filled in, never the current one', () => {
  const links = relatedPages(A, 'portfolio');
  assert.deepEqual(links.map((l) => l.id), ['wallet-scanner', 'wallet-history', 'allowances', 'koincity-stakes', 'liquidity-positions']);
  assert.equal(links[0].href, `../wallet-scanner/?address=${A}`);
  assert.equal(links[2].href, `../allowances/?address=${A}`, 'every wallet page reads ?address= (UX fix 21)');
  assert.match(relatedPages(A, 'portfolio', 'local')[0].href, /&network=local$/);
});

test('nothing for a missing or odd address (no link built from junk)', () => {
  assert.deepEqual(relatedPages('', 'portfolio'), []);
  assert.deepEqual(relatedPages('javascript:alert(1)', 'portfolio'), []);
  assert.deepEqual(relatedPages(`${A}"><script>`, 'portfolio'), []);
});

test('each wallet page has the box and fills it', () => {
  for (const [id] of WALLET_PAGES) {
    assert.ok(existsSync(new URL(`../site/${id}/index.html`, import.meta.url)), id);
    assert.match(readFileSync(new URL(`../site/${id}/index.html`, import.meta.url), 'utf8'), /<p id="related" class="hint related"><\/p>/, id);
    assert.match(readFileSync(new URL(`../site/${id}/app.js`, import.meta.url), 'utf8'), new RegExp(`showRelated\\(document\\.getElementById\\('related'\\), [^,]+, '${id}'`), id);
  }
});

test('names and the address check each say what the other is for (no unexplained overlap)', () => {
  const names = readFileSync(new URL('../site/names/index.html', import.meta.url), 'utf8');
  const book = readFileSync(new URL('../site/address-book/index.html', import.meta.url), 'utf8');
  assert.match(names, /<a href="\.\.\/address-book\/">address check<\/a>/);
  assert.match(book, /To create your own @name, use\s+<a href="\.\.\/names\/">/);
});

test('UX fix 21: every wallet page link uses ?address=, and pages that took another name still read it', () => {
  const files = ['site/wallet-history/app.js', 'site/wallet-scanner/app.js', 'site/burn-rewards/app.js', 'site/assets/related.js'];
  for (const f of files) assert.doesNotMatch(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /\?(owner|addr)=/, f);
  assert.match(readFileSync(new URL('../site/allowances/app.js', import.meta.url), 'utf8'), /get\('address'\) \?\? linkParams\.get\('owner'\)/);
  assert.match(readFileSync(new URL('../site/mana-calculator/app.js', import.meta.url), 'utf8'), /get\('address'\) \?\? linkParams\.get\('addr'\)/);
});
