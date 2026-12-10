// The Chain scavenger hunt page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/scavenger-hunt/index.html');
const app = read('site/scavenger-hunt/app.js');
const lib = read('tools/scavenger-hunt/src/scavenger-hunt.js');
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
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|sessionStorage/i);
  assert.doesNotMatch(code(app), /kondor/i); // (the word is only a clue's answer in the library)
  assert.doesNotMatch(code(lib), /window\.kondor|kondor\./i);
  assert.match(app, /createReader\(/);
  // the only things fetched directly: this site's own two checked lists
  assert.doesNotMatch(code(lib), /fetch\(|localStorage/);
  assert.deepEqual([...code(app).matchAll(/list\('([^']+)'\)/g)].map((m) => m[1]), ['../token-list/mainnet.json', '../known-contracts/mainnet.json']);
  assert.deepEqual([...code(app).matchAll(/fetch\(([^,)]*)/g)].map((m) => m[1]), ['path']);
  // the only thing saved: progress, under its own key, in this browser
  const uses = [...code(app).matchAll(/localStorage\.(\w+)\(([^,)]*)/g)].map((m) => `${m[1]}(${m[2]})`);
  assert.deepEqual(uses, ['getItem(STORE_KEY)', 'setItem(STORE_KEY)']);
  assert.match(lib, /STORE_KEY = 'koinos-tools\.scavenger-hunt\.v1'/);
  // chain reads: blocks only
  assert.deepEqual([...code(lib).matchAll(/reader\.call\('([^']+)'/g)].map((m) => m[1]), ['block_store.get_blocks_by_height']);
});

test('clue links stay on this site and open in a new tab', () => {
  assert.match(app, /a\.target = '_blank';\s*a\.rel = 'noopener noreferrer';/);
  for (const m of lib.matchAll(/link: [`']([^`']+)/g)) assert.match(m[1], /^\.\.\/[a-z-]+\//, m[1]);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/scavenger-hunt/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
