// The I think I got hacked page: safe by the repo's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/got-hacked/index.html');
const app = read('site/got-hacked/app.js');
const lib = read('tools/got-hacked/src/got-hacked.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('text only; no network, wallet calls or storage; the CSP allows only this site', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /fetch\(|createReader|kondor\.|signTransaction|sendTransaction|localStorage|sessionStorage/);
  assert.match(page, /connect-src 'self'; img-src 'self';/);
});

test('no key or seed fields; the page says nobody real asks for them', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase, and nobody real ever will/);
});

test('scripts: this site only', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.ok(TOOL_SOURCES.includes('tools/got-hacked/src'));
});
