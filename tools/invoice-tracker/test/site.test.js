// The Invoice tracker page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/invoice-tracker/index.html');
const app = read('site/invoice-tracker/app.js');
const lib = read('tools/invoice-tracker/src/invoice-tracker.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('read only: nothing is signed or sent; payments are read with the Pay me links check', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|sessionStorage|fetch\(/i);
  assert.match(lib, /readHistoryPage/);
  assert.match(lib, /paymentsInMany/);
});

test('the list is kept only under its own keys (the list, and a copy of one that could not be read), and only the page touches storage', () => {
  assert.doesNotMatch(code(lib), /localStorage/);
  const uses = [...code(app).matchAll(/localStorage\.(\w+)\(([^,)]+)/g)].map((m) => `${m[1]}(${m[2].trim()})`);
  assert.deepEqual(uses.sort(), ['getItem(DAMAGED_KEY)', 'getItem(STORE_KEY)', 'setItem(DAMAGED_KEY)', 'setItem(STORE_KEY)']);
  assert.match(lib, /STORE_KEY = 'koinos-tools\.invoices'/);
});

test('links from a saved file are never used: Pay me links are made again from this site', () => {
  assert.match(app, /readList\([^)]*\{ base: PAY_BASE \}\)/);
  assert.match(app, /const PAY_BASE = new URL\('\.\.\/pay-links\/', location\.href\)\.href/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/invoice-tracker/src', 'tools/pay-links/src', 'tools/wallet-history/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
