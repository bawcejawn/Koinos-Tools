// The escrow page: text only, no key fields, signs only in Kondor, and the site build ships what it needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILT_CODE, TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';
import { NETWORKS } from '../src/escrow.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/escrow/index.html');
const app = read('site/escrow/app.js');
const lib = read('tools/escrow/src/escrow.js');

test('chain and person data are shown as text only, and there are no key or seed fields', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|localStorage|sessionStorage/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 10);
  for (const field of fields) assert.doesNotMatch(field, /seed|phrase|password|mnemonic|secret|wif|private/i, field);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('scripts: pinned bundles from this site, the koilib import map, no inline code except the hashed import map', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(csp, /'sha256-AVX2gRJQGtKH3HeqtHLA\/bOSHL2xzMBpOeHg27Bjj7M='/);
});

test('signing: only through Kondor, and the page sends only what the library checked', () => {
  assert.match(app, /window\.kondor\.getSigner\(address\)/);
  assert.match(app, /sendTransaction\(\) \{\s*throw new Error/);
  assert.doesNotMatch(app, /\.send\(|submit_transaction/);
  assert.match(lib, /transaction\.transaction = await signedAsBuilt\(transaction\.transaction, target, \{ chainId, network, header: wantHeader \}\)/);
  assert.match(lib, /checkNetwork\(provider, network\)/);
  assert.match(lib, /if \(rcChanged\) checkWalletRc\(signedRc, \(await getMana\(provider, payer\)\)\.available\)/);
  assert.match(lib, /if \(transaction\.transaction\.id !== wantId\) throw/);
  // the one-account upload: allowed only when that account is the only one shared (setup checks still run after)
  assert.match(app, /account === \$\('wallet'\)\.value && state\.accounts\.length > 1\) throw new Error\('Pick a NEW account/);
});

test('the wasm is loaded from this site and checked against the pinned fingerprint before use', () => {
  assert.match(app, /fetch\('\.\.\/lib\/escrow\/escrow\.wasm'\)/);
  assert.match(app, /await sha256Hex\(bytes\) !== TEMPLATE_SHA256/);
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/escrow/contract/build/escrow.wasm' && to === 'escrow/escrow.wasm'));
});

test('nodes: mainnet is the official node, local is the kit on this computer', () => {
  assert.equal(NETWORKS.mainnet.rpc, 'https://api.koinos.io');
  assert.equal(NETWORKS.local.rpc, `http://127.0.0.1:${DEFAULTS.rpcPort}`);
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/escrow/src', ...imports, 'tools/upgrade-transparency/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('links on the page go only to Kondor\'s store page, this project, and A Few Pools (Carl\'s site)', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.ok(['github.com', 'chromewebstore.google.com', 'afewpools.com'].includes(host), host);
});

test('the page works like an app: wallet on top, Browse deals and Make a deal tabs, a filterable list', () => {
  const page = readFileSync(new URL('../../../site/escrow/index.html', import.meta.url), 'utf8');
  const app = readFileSync(new URL('../../../site/escrow/app.js', import.meta.url), 'utf8');
  assert.match(page, /<section class="app-card"[\s\S]*id="where"[\s\S]*id="connect"[\s\S]*role="tablist"/);
  assert.match(page, /id="tab-browse"[^>]*aria-selected="true"/);
  assert.match(page, /id="panel-make"[^>]*hidden/);
  for (const id of ['deal-filter', 'only-open', 'recent-deals', 'my-deals', 'read-deal', 'price-line', 'give-amount', 'get-token']) assert.match(page, new RegExp(`id="${id}"`), id);
  // where the deals live is always said in plain words, and mainnet without an escrow offers the test chain
  assert.match(app, /the escrow is not live on mainnet yet/);
  assert.match(app, /Try it on my local test chain/);
  // a cross-chain trade has its own page, linked both ways
  assert.match(page, /href="\.\.\/cross-chain-swap\/"/);
  assert.match(readFileSync(new URL('../../../site/cross-chain-swap/index.html', import.meta.url), 'utf8'), /href="\.\.\/escrow\/"/);
});

test('mainnet: the page uses only the pinned escrow; a pasted or linked address is never used there', () => {
  assert.match(app, /function escrowAddress\(\) \{[\s\S]{0,200}if \(\$\('network'\)\.value === 'mainnet'\) \{\s*if \(!DEPLOYMENTS\.mainnet\) throw[^\n]*\n\s*return DEPLOYMENTS\.mainnet;/);
  assert.match(app, /\$\('escrow'\)\.readOnly = true;/);
  assert.match(app, /params\.get\('escrow'\) \?\? ''\) && \$\('network'\)\.value !== 'mainnet'\) \$\('escrow'\)\.value = params\.get\('escrow'\)/);
  for (const m of app.matchAll(/readEscrow\(\{[^}]*\}/g)) assert.match(m[0], /network: net\.network/, m[0]);
});
