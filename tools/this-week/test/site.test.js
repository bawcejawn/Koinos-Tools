// The This week on Koinos page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/this-week/index.html');
const app = read('site/this-week/app.js');
const lib = read('tools/this-week/src/this-week.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('read only: nothing is signed or sent, and the page reads only files on this site', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage|createReader/i);
  assert.doesNotMatch(code(lib), /fetch\(/, 'the week helpers never use the network');
  assert.deepEqual([...code(app).matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]), ['url'], 'one fetch, inside getJson');
  assert.deepEqual([...code(app).matchAll(/getJson\(([^,)]+)\)/g)].map((m) => m[1]).filter((x) => x !== 'url'), ["'data/week.json'", "'../token-list/mainnet.json'", "'../known-contracts/koindx-pairs.json'", "'../new-on-koinos/new.json'"]);
  assert.match(page, /connect-src 'self';/, 'the page can only read this site');
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/this-week/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
