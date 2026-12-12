// The Event decoder page: safe by the repo's rules. Written by `npm run new-tool`; keep it passing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/event-decoder/index.html');
const app = read('site/event-decoder/app.js');
const lib = read('tools/event-decoder/src/event-decoder.js');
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
  for (const c of [app, lib]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|submit_transaction|privateKey|kondor|localStorage|sessionStorage|fetch\(/i);
  assert.match(app, /createReader\(/);
});

test('scripts: this site only; links to other sites open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/event-decoder/src', 'tools/kit/src', 'tools/tx-explainer/src', 'tools/wallet-scanner/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('decodes only with checked ABIs: through the transaction explainer, never its own Serializer or a chain ABI', () => {
  assert.doesNotMatch(code(lib), /Serializer|readChainAbi|get_contract_meta|decodeEvent\(/);
  assert.match(lib, /explainEvent/);
  assert.doesNotMatch(code(app), /Serializer|readChainAbi/);
});
