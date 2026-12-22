// The Official links page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/official-links/index.html');
const app = read('site/official-links/app.js');
const lib = read('tools/official-links/src/official-links.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('no node and no network: the page reads only its own links.json and the scam reports, and never opens a pasted link', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage|createReader|window\.open|location\.(href|assign|replace)\s*=/i);
  assert.doesNotMatch(code(lib), /fetch\(/);
  const fetches = (c) => [...code(c).matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]);
  assert.deepEqual(fetches(app), ["'links.json'"]);
  assert.deepEqual(fetches(read('site/official-links/reports.js')), ["'../report-scam/reports.json'"]);
});

test('links built from the list open in a new tab, safely', () => {
  assert.match(app, /const outLink = \(href, text\) => el\('a', \{ href, text, target: '_blank', rel: 'noopener noreferrer' \}\)/);
  assert.doesNotMatch(code(app).replace(/const outLink[^\n]*/, ''), /el\('a', \{[^}]*href: (s|site|p\.)/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', 'message.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/official-links/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
