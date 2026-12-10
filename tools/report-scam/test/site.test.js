// The Report a scam page: safe by the repo's rules. Keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/report-scam/index.html');
const app = read('site/report-scam/app.js');
const lib = read('tools/report-scam/src/report-scam.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from the file or a person is shown as text', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('no key or seed fields, no forms or frames, and a warning never to write a key in a report', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form|<textarea/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  assert.match(page, /Never write a private key or seed phrase in a report/);
});

test('it reads only this site\'s reports.json: no chain, no wallet, nothing sent', () => {
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage|createReader|XMLHttpRequest|sendBeacon/i);
  assert.doesNotMatch(code(lib), /fetch\(/);
  assert.deepEqual([...code(app).matchAll(/fetch\(([^,)]+)/g)].map((m) => m[1]), ["'reports.json'"]);
  assert.match(page, /connect-src 'self';/);
  // GitHub is opened in a new tab with no handle back to this page.
  assert.match(app, /window\.open\(.*'_blank', 'noopener,noreferrer'\);/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.ok(TOOL_SOURCES.includes('tools/report-scam/src'));
  // The kinds and reasons on the page are the ones the form and the code know.
  for (const v of ['token', 'contract', 'wallet', 'site', 'fake-copy', 'drainer', 'fake-site', 'fake-airdrop', 'impersonation', 'rug-pull', 'other']) {
    assert.match(page, new RegExp(`<option value="${v}">`), v);
  }
});
