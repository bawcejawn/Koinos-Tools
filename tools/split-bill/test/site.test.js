// The split the bill page: read only (nothing built, signed or sent here), text only, the address book
// only read and in one place, scripts from this site only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/split-bill/index.html');
const app = read('site/split-bill/app.js');
const split = read('tools/split-bill/src/split.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from a link, the chain or a person is shown as text', () => {
  for (const c of [app, split]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('read only: no wallet signing, no koilib, no key fields; paying goes to the Pay me links page', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  for (const c of [app, split]) assert.doesNotMatch(code(c), /koilib|kondor|getSigner|signTransaction|sendTransaction|privateKey|pay\.js/);
  assert.doesNotMatch(page, /koilib|kondor/, 'no wallet libraries loaded');
  assert.match(app, /shareLink\(bill, i, new URL\('\.\.\/pay-links\/', location\.href\)\.href\)/);
});

test('the address book is only read, in one place; never the guest wallet', () => {
  assert.equal([...code(app).matchAll(/localStorage/g)].length, 1);
  assert.doesNotMatch(code(app), /sessionStorage|guest|storeBook|saveEntry|setItem/i);
});

test('scripts: this site only; nodes: mainnet is the official node', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', 'calculator.js', '../assets/wallet.js']);
  assert.match(page, /script-src 'self';/, 'no inline or eval scripts');
  assert.match(app, /mainnet: 'https:\/\/api\.koinos\.io'/);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...split.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/split-bill/src', 'tools/address-book/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
