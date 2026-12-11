// The Classroom pack page: safe by the repo's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/classroom-pack/index.html');
const app = read('site/classroom-pack/app.js');
const lib = read('tools/classroom-pack/src/classroom-pack.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form|<input|<textarea/i);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('nothing is read, kept or sent: no node, no storage, no fetch', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage|fetch\(|createReader|XMLHttpRequest|WebSocket/i);
});

test('scripts: this site only; the book opens in a new tab, safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.match(app, /a\.rel = 'noopener noreferrer'/);
  for (const dir of ['tools/classroom-pack/src', 'tools/glossary/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
