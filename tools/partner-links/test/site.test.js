// The Partner links page: safe by the repo's rules.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/partner-links/index.html');
const app = read('site/partner-links/app.js');
const lib = read('tools/partner-links/src/partner-links.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything is set as text, and outside links open in a new tab without the referrer', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.match(app, /target: '_blank', rel: 'noopener noreferrer'/);
});

test('no network, no wallet, no storage; the CSP allows only this site', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /fetch\(|XMLHttpRequest|kondor|localStorage|sessionStorage|createReader/i);
  assert.match(page, /connect-src 'self'; img-src 'self';/);
  assert.doesNotMatch(page, /<input|<form|<iframe|type="password"/i);
  assert.match(page, /never asks for a private key or seed phrase/);
  assert.match(page, /never changes a grade, warning or verified mark/);
});

test('scripts: this site only', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.ok(TOOL_SOURCES.includes('tools/partner-links/src'));
});
