// The tip jar page: read only (nothing built, signed or sent here), text only, the address book only read
// and in one place, scripts from this site only, the QR code drawn from its module grid.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/tip-jar/index.html');
const app = read('site/tip-jar/app.js');
const tip = read('tools/tip-jar/src/tip.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from a link, the chain or a person is shown as text', () => {
  for (const c of [app, tip]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.doesNotMatch(code(app), /createSvgTag|createImgTag|createTableTag|createDataURL/, 'the QR library\'s HTML helpers are never used');
});

test('read only: no wallet signing, no koilib, no key fields; tips are paid on the Pay me links page', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  for (const c of [app, tip]) assert.doesNotMatch(code(c), /koilib|kondor|getSigner|signTransaction|sendTransaction|privateKey|pay\.js/);
  assert.doesNotMatch(page, /koilib|kondor\.min/, 'no wallet libraries loaded');
  assert.match(app, /tipPayLink\(req, new URL\('\.\.\/pay-links\/', location\.href\)\.href\)/);
});

test('the address book is only read, in one place', () => {
  assert.equal([...code(app).matchAll(/localStorage/g)].length, 1);
  assert.doesNotMatch(code(app), /sessionStorage|guest|storeBook|saveEntry|setItem/i);
});

test('scripts: this site only; nodes: mainnet is the official node; links outside open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', 'supporters.js', '../assets/wallet.js']);
  assert.match(page, /script-src 'self';/);
  assert.match(app, /mainnet: 'https:\/\/api\.koinos\.io'/);
  assert.match(app, /from '\.\.\/lib\/qrcode-generator\/qrcode\.mjs'/);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...tip.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/tip-jar/src', 'tools/address-book/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('the supporters wall reads only this site\'s own files and shows them as text', () => {
  const wall = read('site/tip-jar/supporters.js');
  const lib = read('tools/tip-jar/src/supporters.js');
  for (const c of [wall, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function|localStorage|kondor|signTransaction/);
  assert.deepEqual([...code(wall).matchAll(/getJson\('([^']+)'\)/g)].map((m) => m[1]), ['../tools.json', 'supporters.json']);
  assert.doesNotMatch(code(wall), /api\.koinos|rpc|createReader/, 'the page never reads a node for the wall');
  assert.match(wall, /checkWall\(/);
});
