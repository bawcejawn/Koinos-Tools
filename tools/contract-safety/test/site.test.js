// The Contract safety check page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/contract-safety/index.html');
const app = read('site/contract-safety/app.js');
const lib = read('tools/contract-safety/src/contract-safety.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('read only: nothing is signed or sent, and reads go through the kit\'s read-only client', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage/i);
  assert.doesNotMatch(code(lib), /fetch\(/);
  // The page fetches only this site's own files (its public lists and the chain memory); the chain goes through the kit.
  assert.deepEqual([...code(app).matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]), ['url']);
  assert.deepEqual([...code(app).matchAll(/(?<!\.)\bget\('([^']+)'\)/g)].map((m) => m[1]), ['../lib/chain-memory/mainnet/contract-index.json']);
  assert.match(code(app), /loadSiteFiles\(new URL\('\.\.\/', location\.href\)\.href\)/);
  assert.match(app, /createReader\(/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/contract-safety/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
