// The Connect button kit page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/connect-button-kit/index.html');
const app = read('site/connect-button-kit/app.js');
const lib = read('tools/connect-button-kit/src/connect-button-kit.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the chain or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('it only asks for public accounts: no signing, no sending, no reads, nothing kept', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|signMessage|submit_transaction|privateKey|localStorage|sessionStorage|createReader|fetch\(|XMLHttpRequest|WebSocket|innerHTML/i);
  // The page asks through the site's wallet spot; only the stand-alone kit may call Kondor itself, and only getAccounts.
  assert.doesNotMatch(code(app), /window\.kondor|getAccounts/);
  assert.match(app, /kondorAccounts\(\)/);
  assert.deepEqual([...code(lib).matchAll(/kondor\.(\w+)/g)].map((m) => m[1]).filter((n, i, all) => all.indexOf(n) === i), ['getAccounts']);
  assert.match(page, /connect-src 'self';/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/connect-button-kit/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
