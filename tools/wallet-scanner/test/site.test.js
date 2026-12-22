// The scanner's web page: read only, text only, nothing from other sites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';
import { MAINNET_CHAIN_ID, SITE_FILES, SITE_URL } from '../src/scanner.js';
import { MAINNET_CHAIN_ID as KIT_MAINNET } from '../../local-chain/src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/wallet-scanner/index.html');
const app = read('site/wallet-scanner/app.js');
const lib = read('tools/wallet-scanner/src/scanner.js');

test('the page and the scanner show chain data as text only, and have no key or seed fields', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|submit_transaction|localStorage|sessionStorage|kondor/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 5);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.match(page, /never asks for a private key or seed phrase/);
  assert.match(page, /id="health"/);
  assert.match(page, /id="example-fix"/);
  assert.match(app, /showExample\('clean'\)/);
  assert.match(app, /healthScore/);
  assert.match(app, /Example only/);
  assert.match(read('site/wallet-scanner/score.css'), /min-height: 44px/);
});

test('scripts come from this site only, with no inline script and no eval', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'none'/);
});

test('the page links only to this project and to KoinosScan for addresses', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.equal(host, 'github.com', host);
  assert.match(app, /https:\/\/koinosscan\.com\/address\/\$\{encodeURIComponent\(address\)\}/);
  // Links to other tools go to a fixed set of this site's own pages.
  assert.match(app, /TOOL_PAGES = new Set\(\['allowances', 'token-list', 'source-verification', 'upgrade-transparency', 'token-launch', 'report-scam', 'contract-safety', 'token-report-card'\]\)/);
});

test('nodes: mainnet is the official node, local is the kit on this computer', () => {
  assert.match(app, /url: 'https:\/\/api\.koinos\.io', network: 'mainnet'/);
  assert.match(app, new RegExp(`url: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}', network: 'test'`));
  assert.equal(MAINNET_CHAIN_ID, KIT_MAINNET);
});

test('the site build copies the scanner, and the lists it reads are on the site', () => {
  assert.ok(TOOL_SOURCES.includes('tools/wallet-scanner/src'));
  for (const dep of ['tools/upgrade-transparency/src', 'tools/token-list/src']) assert.ok(TOOL_SOURCES.includes(dep), dep);
  for (const path of Object.values(SITE_FILES)) JSON.parse(read(`site/${path}`));
  assert.equal(SITE_URL, 'https://koinos-tools.pages.dev/');
});

test('the scanner imports nothing but this repo\'s own dependency-free files', () => {
  const imports = [...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual(imports.sort(), ['../../contract-audit/src/lookup.js', '../../contract-diff/src/templates.js', '../../kit/src/chain-id.js', '../../kit/src/text.js', '../../known-contracts/src/known.js', '../../report-scam/src/report-scam.js', '../../token-launch/src/settings.js', '../../token-list/src/same-names.js', '../../token-list/src/token-list.js', '../../upgrade-transparency/src/upgrades.js']);
  // Those files and everything they import in turn: dependency-free (no koilib, Kondor or Node.js parts).
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = read(file);
    assert.doesNotMatch(src, /from '(koilib|kondor-js|node:)/, file);
    for (const m of src.matchAll(/from '(\.[^']+)'/g)) walk(new URL(m[1], new URL(file, 'file:///r/')).pathname.slice(3));
  };
  for (const file of imports) walk(`tools/${file.replace('../../', '')}`);
  assert.ok(seen.has('tools/token-lock/src/builds.js'), 'the token lock builds come from the koilib-free file');
});
