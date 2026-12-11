// The wallet proof page: asks the wallet for a message signature only (never a transaction), reads
// nothing from the chain, shows text only, reads the address book in one place.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/wallet-proof/index.html');
const app = read('site/wallet-proof/app.js');
const proof = read('tools/wallet-proof/src/proof.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from a link or a person is shown as text', () => {
  for (const c of [app, proof]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
});

test('the wallet is asked for a proof message signature only; no key fields; no chain', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  for (const c of [app, proof]) assert.doesNotMatch(code(c), /signTransaction|sendTransaction|signHash|privateKey|fromWif|fromSeed|Serializer|Contract|Provider|fetch\(/);
  assert.match(app, /signProof\(signer, message\)/);
  assert.match(proof, /readProofMessage\(message\); \/\/ never ask a wallet to sign anything but a proof message\n  const signature = await signer\.signMessage\(message\);/);
});

test('the address book is only read, in one place', () => {
  assert.equal([...code(app).matchAll(/localStorage/g)].length, 1);
  assert.doesNotMatch(code(app), /sessionStorage|guest|storeBook|saveEntry|setItem/i);
});

test('scripts: this site only, koilib through the import map; links outside open safely', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://gitlab.com/bawcejawn-group/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  for (const dir of ['tools/wallet-proof/src', 'tools/address-book/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
