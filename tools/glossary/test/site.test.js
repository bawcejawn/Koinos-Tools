// The glossary page: safe by the repo's rules. Keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/glossary/index.html');
const app = read('site/glossary/app.js');
const lib = read('tools/glossary/src/glossary.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no network, no wallet, no storage: the words come with the page', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /fetch\(|XMLHttpRequest|sendBeacon|WebSocket|localStorage|sessionStorage|window\.kondor|signTransaction/);
  assert.match(page, /connect-src 'self';/);
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
});

test('scripts: this site only; outside links open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.ok(TOOL_SOURCES.includes('tools/glossary/src'));
  // "See it" links are built from a checked tool id only.
  assert.match(app, /href: `\.\.\/\$\{w\.tool\}\/`/);
});
