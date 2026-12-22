// site/assets/viewer.js (shared result reports) and the wallet tabs in site/assets/related.js.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { AFP_TOKENS, afpSwap, afpUrl, keepNodes } from '../site/assets/viewer.js';
import { WALLET_TABS, walletTabs } from '../site/assets/related.js';

const A = '15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL';

test('A Few Pools links go to afewpools.com and are tagged ref=tools', () => {
  const u = new URL(afpUrl('pools.html', { view: 'koincity', empty: '' }));
  assert.equal(u.origin, 'https://afewpools.com');
  assert.equal(u.pathname, '/pools.html');
  assert.equal(u.searchParams.get('view'), 'koincity');
  assert.equal(u.searchParams.has('empty'), false);
  assert.equal(u.searchParams.get('ref'), 'tools');
  assert.equal(new URL(afpUrl('//evil.example/x')).origin, 'https://afewpools.com', 'a path never leaves the site');
});

test('swap links fill the pair only for tokens A Few Pools lists', () => {
  const u = new URL(afpSwap('koin', 'vusdt', '1.5'));
  assert.equal(u.pathname, '/swap.html');
  assert.equal(u.searchParams.get('from'), 'KOIN');
  assert.equal(u.searchParams.get('to'), 'vUSDT');
  assert.equal(u.searchParams.get('amount'), '1.5');
  assert.equal(afpSwap('K0IN', 'KOIN'), 'https://afewpools.com/swap.html?ref=tools', 'a copy token gets no pre-filled pair');
  assert.equal(afpSwap('KOIN', 'KOIN'), 'https://afewpools.com/swap.html?ref=tools');
  assert.equal(new URL(afpSwap('KOIN', 'VHP', '1e9')).searchParams.has('amount'), false, 'odd amounts are dropped');
  assert.equal(new URL(afpSwap('KOIN', 'VHP', '0.123456789')).searchParams.has('amount'), false, 'at most 8 decimals');
  assert.deepEqual(AFP_TOKENS, ['KOIN', 'VHP', 'vETH', 'vUSDT', 'vUSDC', 'UP', 'RLE', 'KOINDX']);
});

test('keepNodes drops a missing piece so the page never prints the word null', () => {
  const node = { name: 'p' };
  assert.deepEqual(keepNodes(node, null, undefined), [node]);
  assert.deepEqual(keepNodes(null, null), []);
  assert.deepEqual(keepNodes(node, 0, ''), [node, 0, ''], 'a real zero or an empty string is kept');
});

test('reports set text only (no HTML from chain or user data)', () => {
  const src = readFileSync('site/assets/viewer.js', 'utf8');
  assert.doesNotMatch(src, /innerHTML|insertAdjacentHTML|outerHTML/);
});

test('wallet tabs: every wallet page, the address filled in, the current page marked', () => {
  const tabs = walletTabs(A, 'portfolio');
  assert.deepEqual(tabs.map((t) => t.id), WALLET_TABS.map((t) => t[0]));
  assert.equal(tabs.find((t) => t.current).id, 'portfolio');
  assert.equal(tabs.find((t) => t.id === 'allowances').href, `../allowances/?address=${A}`);
  assert.equal(tabs.find((t) => t.id === 'wallet-scanner').href, `../wallet-scanner/?address=${A}`);
  assert.match(walletTabs(A, 'portfolio', 'local')[0].href, /network=local/);
  assert.equal(walletTabs('javascript:alert(1)', 'x')[0].href, '../portfolio/', 'no link built from junk');
});

test('every wallet tab page exists, has the tabs, and an address box that fills from the wallet', () => {
  for (const [id] of WALLET_TABS) {
    const file = `site/${id}/index.html`;
    assert.ok(existsSync(file), file);
    const html = readFileSync(file, 'utf8');
    assert.match(html, new RegExp(`<nav class="wallet-tabs" data-current="${id}"`), file);
    const box = html.match(/<(?:input|textarea)[^>]*data-wallet-fill="koinos"[^>]*>/)?.[0] ?? '';
    assert.match(box, /data-wallet-cta/, file);
    const run = box.match(/data-wallet-run="([a-z-]+)"/)?.[1];
    assert.ok(run, `${file}: the box says which button to press`);
    assert.match(html, new RegExp(`id="${run}"`), `${file}: the run button exists`);
  }
});

test('pages with wallet reports load the shared report helper', () => {
  for (const id of readdirSync('site')) {
    const app = `site/${id}/app.js`;
    if (!existsSync(app)) continue;
    const src = readFileSync(app, 'utf8');
    if (/from '\.\.\/assets\/viewer\.js'/.test(src)) assert.match(src, /report\(|fillReport\(|actions\(|keepNodes\(|afpUrl\(|afpSwap\(/, app);
  }
});

test('nothing sends people to the KoinCity website: it is gone (Carl, 2026-12-06)', () => {
  const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = `${dir}/${d.name}`;
    if (d.isDirectory()) return ['lib', 'node_modules', 'local-chain-data'].includes(d.name) ? [] : walk(p);
    return /\.(html|js|json|md)$/.test(d.name) ? [p] : [];
  });
  for (const file of [...walk('site'), ...walk('docs'), ...walk('standards'), 'README.md']) {
    assert.doesNotMatch(readFileSync(file, 'utf8'), /https?:\/\/(www\.)?koincity\.(com|io)/i, file);
  }
});
