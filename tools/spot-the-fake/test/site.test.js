// The Spot the fake page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/spot-the-fake/index.html');
const app = read('site/spot-the-fake/app.js');
const lib = read('tools/spot-the-fake/src/spot-the-fake.js');
const everyday = read('tools/spot-the-fake/src/everyday.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib, everyday]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('nothing is signed or sent, no node is read: only this site\'s token list files', () => {
  for (const c of [app, lib, everyday]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|window\.kondor|localStorage|sessionStorage|createReader|XMLHttpRequest|WebSocket/i);
  for (const c of [lib, everyday]) assert.doesNotMatch(code(c), /fetch\(/);
  assert.deepEqual([...code(app).matchAll(/get\('(\.\.\/[^']+)'\)/g)].map((m) => m[1]), ['../token-list/mainnet.json', '../token-list/same-names.json']);
  assert.match(page, /connect-src 'self';/);
  assert.doesNotMatch(code(app), /fetch\('(?!\.\.\/token-list\/)|fetch\((?!path)/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.ok(TOOL_SOURCES.includes('tools/spot-the-fake/src'));
});
