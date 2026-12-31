// The wallet history page: read only, text only, links only to this site and one explorer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';
import { EXPLORERS } from '../src/history.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/wallet-history/index.html');
const app = read('site/wallet-history/app.js');
const lib = read('tools/wallet-history/src/history.js');

test('the page and the library show chain data as text only, and have no key or seed fields', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|submit_transaction|kondor|localStorage|sessionStorage/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 4);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
});

test('scripts come from this site only, with no inline script, no eval and no koilib', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
});

test('links: only this project on the page; the explorer link is fixed and encoded', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.equal(host, 'github.com', host);
  assert.deepEqual(EXPLORERS.map((x) => x.name), ['KoinosScan']);
  assert.equal(EXPLORERS[0].tx('0x1220ab'), 'https://koinosscan.com/tx/0x1220ab');
  assert.equal(EXPLORERS[0].tx('a/../b?c'), 'https://koinosscan.com/tx/a%2F..%2Fb%3Fc');
  assert.match(app, /rel: 'noopener noreferrer'/);
  // Explorer links only on mainnet: a test chain's transactions are not on any explorer.
  assert.match(app, /if \(isMainnetChainId\(state\.chainId\)\) \{/);
});

test('nodes: mainnet is the official node, local is the kit on this computer', () => {
  const nodes = read('site/assets/node-choice.js'); // the shared node choice
  assert.match(app, /import \{[^}]*\bnodeUrl\b[^}]*\} from '\.\.\/assets\/node-choice\.js'/);
  assert.match(nodes, /url: 'https:\/\/api\.koinos\.io'/);
  assert.match(nodes, new RegExp(`url: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}'`));
});

test('the site build copies the library and what it imports', () => {
  for (const dep of ['tools/wallet-history/src', 'tools/wallet-scanner/src', 'tools/upgrade-transparency/src', 'tools/token-list/src', 'tools/abi-registry/src']) assert.ok(TOOL_SOURCES.includes(dep), dep);
});

test('the library imports only dependency-free files of this repo (no koilib decoders)', () => {
  const imports = [...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1]).sort();
  assert.deepEqual(imports, ['../../abi-registry/src/abi.js', '../../token-list/src/token-list.js', '../../upgrade-transparency/src/upgrades.js', '../../wallet-scanner/src/scanner.js']);
  for (const file of imports) assert.doesNotMatch(read(`tools/${file.replace('../../', '')}`), /from '(koilib|kondor-js|node:)/, file);
});

test('the transaction explainer accepts a linked id, and only a well-formed one', () => {
  const tx = read('site/tx-explainer/app.js');
  assert.match(tx, /const linkedId = params\.get\('id'\);\nif \(linkedId && \/\^0x1220\[0-9a-f\]\{64\}\$\/\.test\(linkedId\)\) \{/);
});
