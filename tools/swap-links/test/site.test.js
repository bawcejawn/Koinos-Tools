// The swap links page: links only, text only, nothing from afewpools.com loads unasked.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/swap-links/index.html');
const app = read('site/swap-links/app.js');
const lib = read('tools/swap-links/src/links.js');

test('links only: no chain calls, no keys, text only', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /fetch\(|rpc\(|privateKey|signTransaction|kondor|localStorage|sessionStorage/i);
  }
  assert.doesNotMatch(lib, /^import /m, 'no dependencies');
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i, 'no frame in the page itself');
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
});

test('the only frame allowed is A Few Pools, made after a click, sandboxed', () => {
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /frame-src https:\/\/afewpools\.com;/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.equal((app.match(/createElement\('iframe'\)/g) ?? []).length, 1);
  assert.match(app, /ui\.preview\.addEventListener\('click', \(\) => \{\s*const frame = document\.createElement\('iframe'\)/);
  assert.match(app, /setAttribute\('sandbox', 'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox'\)/);
});

test('scripts from this site only; links to A Few Pools open safely; build copies the library', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  const links = [...page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)];
  for (const m of links) assert.ok(['gitlab.com', 'afewpools.com'].includes(new URL(m[1]).hostname), m[1]);
  for (const m of links) if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  assert.match(page, /id="open" class="button"[^>]*>Swap on A Few Pools</);
  assert.ok(TOOL_SOURCES.includes('tools/swap-links/src'));
});

test('the picture book\'s A Few Pools swap links (if any) use real token addresses and ref=book, never KOIN to UP', () => {
  const book = read('site/book/chapters.js');
  // BUN and FLOUR are not on A Few Pools' official list, so the book links the pool's liquidity page instead (2026-12-08)
  const hrefs = [...book.matchAll(/https:\/\/afewpools\.com\/swap\.html[^'"]*/g)].map((m) => m[0]);
  for (const h of hrefs) {
    const u = new URL(h);
    assert.match(u.searchParams.get('from') ?? '', /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/, h);
    assert.match(u.searchParams.get('to') ?? '', /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/, h);
    assert.equal(u.searchParams.get('ref'), 'book', h);
  }
  assert.doesNotMatch(book, /17t977jJZ7DYKPQsjqtStbpvmde1DditXW/, 'UP is not the book\'s swap');
});
