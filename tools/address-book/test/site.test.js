// The address book page: read only on the chain, text only, the book kept in this browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/address-book/index.html');
const app = read('site/address-book/app.js');
const lib = read('tools/address-book/src/address-book.js');
const code = (text) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

test('the page and the library show data as text only, and have no key or seed fields', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|submit_transaction|kondor|sessionStorage/i);
  }
  assert.doesNotMatch(code(lib), /localStorage/, 'the library is given a storage, it never reaches for one');
  assert.equal([...code(app).matchAll(/localStorage/g)].length, 1, 'the page touches localStorage in one place');
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 8);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
});

test('scripts come from this site only, with no inline script and no koilib', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.doesNotMatch(app + lib, /koilib/);
});

test('links go only to this project and to its own tool pages', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.equal(host, 'gitlab.com', host);
  for (const folder of [...app.matchAll(/pageLink\('([a-z-]+)'/g)].map((m) => m[1])) {
    assert.ok(read(`site/${folder}/app.js`).includes("params.get('address')"), `${folder} reads ?address=`);
  }
});

test('a link only fills the check box; the check (reads only) runs by itself only from the site search (&check=1)', () => {
  assert.match(app, /if \(fromLink && \/\^1\[1-9A-HJ-NP-Za-km-z\]\{25,34\}\$\/\.test\(fromLink\)\) ui\.target\.value = fromLink;/);
  const start = app.slice(app.indexOf('// ---- start ----'));
  assert.deepEqual([...start.matchAll(/check\(\)/g)].length, 1);
  assert.match(start, /if \(ui\.target\.value && params\.get\('check'\) === '1'\) check\(\);/);
});

test('nodes: mainnet is the official node, local is the kit on this computer', () => {
  assert.match(app, /url: 'https:\/\/api\.koinos\.io'/);
  assert.match(app, new RegExp(`url: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}'`));
});

test('the site build copies the library and everything the page imports', () => {
  const libImports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  const appImports = [...app.matchAll(/from '\.\.\/lib\/(tools\/[^/]+\/src)\/[^']+'/g)].map((m) => m[1]);
  assert.ok(libImports.length >= 3 && appImports.length >= 3);
  for (const dir of ['tools/address-book/src', ...libImports, ...appImports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
  for (const file of [...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1])) {
    assert.match(file, /^\.\.\/\.\.\/[a-z-]+\/src\/[a-z-]+\.js$/, file);
    assert.doesNotMatch(read(`tools/${file.replace('../../', '')}`), /from '(koilib|kondor-js|node:)/, file);
  }
});
