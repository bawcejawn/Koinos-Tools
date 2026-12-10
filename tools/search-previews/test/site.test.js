// The Found in search, nice when shared page: safe by the repo's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/search-previews/index.html');
const app = read('site/search-previews/app.js');
const lib = read('tools/search-previews/src/search-previews.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything shown is set as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form|<input/i);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('reads only this site: no node, no wallet, no storage, and the CSP allows nothing else', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|privateKey|kondor|localStorage|sessionStorage|createReader/i);
  assert.match(page, /connect-src 'self'; img-src 'self';/);
  for (const m of code(app).matchAll(/fetch\(([^,)]+)/g)) assert.match(m[1], /^`?'?\.\.\//, `fetch only this site: ${m[1]}`);
  // The picture shown comes from this site only, whatever the page's tag says.
  assert.match(app, /'\.\.\/assets\/share-card\.png' : ''/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.ok(TOOL_SOURCES.includes('tools/search-previews/src'));
});

test('every feed and sitemap address has its own Copy button', () => {
  for (const id of ['feed-new', 'feed-week', 'sitemap', 'preview-url', 'code-example']) {
    assert.match(page, new RegExp(`data-copy="${id}"`), id);
    assert.match(page, new RegExp(`id="${id}"`), id);
  }
});
