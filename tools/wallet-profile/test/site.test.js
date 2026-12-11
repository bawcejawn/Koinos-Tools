// The Wallet profile page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/wallet-profile/index.html');
const app = read('site/wallet-profile/app.js');
const lib = read('tools/wallet-profile/src/wallet-profile.js');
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
  // The only fetch is this site's own producer list.
  assert.deepEqual([...code(app).matchAll(/fetch\(([^,)]*)/g)].map((m) => m[1]), ["'../health-board/producers.json'"]);
  assert.doesNotMatch(code(lib), /fetch\(/);
  assert.match(app, /createReader\(/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/wallet-profile/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('the producer card link works: the health board shows the asked producer\'s card', () => {
  const board = read('site/health-board/app.js');
  assert.match(board, /get\('producer'\)/);
  assert.match(board, /id: `producer-\$\{c\.address\}`/);
  assert.match(board, /\.\.\.\(ASKED_PRODUCER \? \[ASKED_PRODUCER\] : \[\]\)/); // shown even when not watched
});
