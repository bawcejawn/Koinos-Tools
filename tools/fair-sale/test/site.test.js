// The fair sale page: text only, no key fields, signs only in Kondor, imports only what the library exports,
// and the site build ships what it needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILT_CODE, TOOL_SOURCES } from '../../../scripts/build-site.js';
import * as sale from '../src/sale.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/fair-sale/index.html');
const app = read('site/fair-sale/app.js');
const lib = read('tools/fair-sale/src/sale.js');

test('every name the page imports is exported by the library', () => {
  const block = app.match(/import \{([^}]+)\} from '\.\.\/lib\/tools\/fair-sale\/src\/sale\.js'/)[1];
  const names = block.split(',').map((s) => s.trim()).filter(Boolean);
  assert.ok(names.length > 10);
  for (const n of names) assert.ok(n in sale, `sale.js does not export ${n}`);
});

test('every element id the script uses exists on the page', () => {
  const ids = new Set([...app.matchAll(/\$\('([a-z0-9-]+)'\)/g)].map((m) => m[1]));
  for (const list of app.matchAll(/\[((?:'[a-z0-9-]+',?\s*)+)\]/g)) {
    for (const m of list[1].matchAll(/'([a-z0-9-]+)'/g)) if (!['secondary', 'buy', 'sell', 'fund', 'finish'].includes(m[1])) ids.add(m[1]);
  }
  for (const id of ids) assert.match(page, new RegExp(`id="${id}"`), id);
});

test('chain and person data are shown as text only, and there are no key or seed fields', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|localStorage|sessionStorage/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 10);
  for (const field of fields) assert.doesNotMatch(field, /seed|phrase|password|mnemonic|secret|wif|private/i, field);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('scripts: pinned bundles from this site, the koilib import map, no inline code except the hashed import map', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wizard.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
});

test('signing: only through Kondor, and every action goes through the checked library calls', () => {
  assert.match(app, /window\.kondor\.getSigner\(address\)/);
  assert.match(app, /sendTransaction\(\) \{\s*throw new Error/);
  assert.doesNotMatch(app, /\.send\(|submit_transaction|signAndSend/);
  assert.equal([...app.matchAll(/await sendSaleAction\(/g)].length, 1);
  assert.equal([...app.matchAll(/await deploySale\(/g)].length, 1);
  // the person's risk tick box is what allows an unverified token, never a constant
  for (const m of app.matchAll(/allowUnverified: ([^,\n]+)/g)) assert.match(m[1], /\$\('(deploy-)?unverified-ok'\)\.checked/);
  // a risk tick for one sale never carries over to another
  assert.match(app, /function forgetSale\(\) \{[^}]*\$\('unverified-ok'\)\.checked = false;/);
  // the limit sent is the one shown on the first press, not a fresh quote
  assert.match(app, /state\.armed = \{ key, limit \}/);
  assert.match(app, /limit = state\.armed\.limit;/);
});

test('the wasm is loaded from this site and checked against the pinned fingerprint before use', () => {
  assert.match(app, /fetch\('\.\.\/lib\/fair-sale\/fair-sale\.wasm'\)/);
  assert.match(app, /await sha256Hex\(bytes\) !== TEMPLATE_SHA256/);
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/fair-sale/contract/build/fair-sale.wasm' && to === 'fair-sale/fair-sale.wasm'));
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/fair-sale/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('links on the page go only to Kondor\'s store page, Koinos docs and this project', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.ok(['github.com', 'chromewebstore.google.com'].includes(host), host);
});
