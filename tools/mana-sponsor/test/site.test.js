// The Mana sponsor for any app page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/mana-sponsor/index.html');
const app = read('site/mana-sponsor/app.js');
const lib = read('tools/mana-sponsor/src/mana-sponsor.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('transactions are signed in the person\'s own wallet only, after a check box', () => {
  assert.doesNotMatch(code(app), /privateKey|fromWif|fromSeed|localStorage|signHash/);
  assert.match(page, /Check before you sign/);
  assert.match(app, /kondorAccounts\(\)/);
  assert.doesNotMatch(app, /kondor\.getAccounts\(/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wizard.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/mana-sponsor/src', 'tools/kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('start here: three paths, each leads to a step that is on the page (Carl, 2026-12-17)', () => {
  const tiles = [...page.matchAll(/class="path-tile" data-path="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(tiles, ['get', 'run', 'new']);
  const goal = Object.fromEntries([...app.matchAll(/(get|run|new): '([\w-]+)'/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual(Object.keys(goal), tiles);
  for (const id of Object.values(goal)) assert.match(page, new RegExp(`id="${id}"`), id);
  assert.match(page, /id="station-row"/);
  // The station shows as meters, and the upgrade wallet is folded away under Advanced.
  for (const id of ['tank-mana', 'gauges', 'my-gauge']) assert.match(page, new RegExp(`id="${id}"`));
  assert.match(page, /<details class="advanced">\s*<summary>Advanced: upgrade wallet[\s\S]*?id="setup-upgrader"[\s\S]*?<\/details>/);
});
