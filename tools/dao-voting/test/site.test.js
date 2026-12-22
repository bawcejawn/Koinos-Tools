// The DAO voting page: text only, no key fields, signs only in Kondor, imports only what the library exports,
// and the site build ships what it needs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUILT_CODE, TOOL_SOURCES } from '../../../scripts/build-site.js';
import * as dao from '../src/dao.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/dao-voting/index.html');
const app = read('site/dao-voting/app.js');
const lib = read('tools/dao-voting/src/dao.js');

test('every name the page imports is exported by the library', () => {
  const block = app.match(/import \{([^}]+)\} from '\.\.\/lib\/tools\/dao-voting\/src\/dao\.js'/)[1];
  const names = block.split(',').map((s) => s.trim()).filter(Boolean);
  assert.ok(names.length > 10);
  for (const n of names) assert.ok(n in dao, `dao.js does not export ${n}`);
});

test('every element id the script uses exists on the page', () => {
  const ids = new Set([...app.matchAll(/\$\('([a-z0-9-]+)'\)/g)].map((m) => m[1]));
  for (const list of app.matchAll(/\[((?:'[a-z0-9-]+',?\s*)+)\]/g)) {
    for (const m of list[1].matchAll(/'([a-z0-9-]+)'/g)) if (!['yes', 'no', 'abstain', 'secondary'].includes(m[1])) ids.add(m[1]);
  }
  for (const id of ids) assert.match(page, new RegExp(`id="${id}"`), id);
});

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
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wizard.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline/);
});

test('signing: only through Kondor, and every action goes through the checked library calls', () => {
  assert.match(app, /walletSigner\(address\)/);
  assert.match(app, /sendTransaction\(\) \{\s*throw new Error/);
  assert.doesNotMatch(app, /\.send\(|submit_transaction|signAndSend/);
  assert.equal([...app.matchAll(/await sendDaoAction\(/g)].length, 2);
  assert.equal([...app.matchAll(/await createDao\(/g)].length, 1);
  assert.equal([...app.matchAll(/await deployDaoContract\(/g)].length, 1);
  // the person's risk tick box is what allows an unverified token, never a constant
  for (const m of app.matchAll(/allowUnverified: ([^,\n]+)/g)) assert.match(m[1], /\$\('(create-)?unverified-ok'\)\.checked/);
});

test('the wasm is loaded from this site and checked against the pinned fingerprint before use', () => {
  assert.match(app, /fetch\('\.\.\/lib\/dao-voting\/dao-voting\.wasm'\)/);
  assert.match(app, /await sha256Hex\(bytes\) !== TEMPLATE_SHA256/);
  assert.ok(BUILT_CODE.some(([from, to]) => from === 'tools/dao-voting/contract/build/dao-voting.wasm' && to === 'dao-voting/dao-voting.wasm'));
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/dao-voting/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('links on the page go only to Kondor\'s store page, Koinos docs and this project', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.ok(['github.com', 'chromewebstore.google.com'].includes(host), host);
});

test('a shared link can\'t swap in another DAO contract on mainnet, and the make-a-DAO review shows the token address', () => {
  assert.match(app, /params\.get\('contract'\) \?\? ''\) && \$\('network'\)\.value !== 'mainnet'\)/);
  assert.match(app, /el\('li', \{ text: `Token: \$\{args\.token\}` \}\)/);
  assert.match(app, /\$\('dao-contract'\)\.readOnly = mainnet && !!DEPLOYMENTS\.mainnet/);
});

test('the DAO list shows each DAO\'s token address, a warning for unverified tokens, and who made it (audit 2026-12-08)', () => {
  const list = app.slice(app.indexOf("$('list-daos').addEventListener"), app.indexOf("$('recent').addEventListener"));
  assert.match(list, /unverifiedTokens\(\[d\.token\]/);
  assert.match(list, /`Token: \$\{d\.token\}/);
  assert.match(list, /`Made by: \$\{d\.creator\}/);
  assert.match(list, /Not on the verified token list/);
  assert.doesNotMatch(list, /innerHTML/);
});

test('AB-139: the DAO list reads on past the newest 50 (junk DAOs can\'t hide real ones) and marks your own', () => {
  const app = readFileSync(new URL('../../../site/dao-voting/app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../../site/dao-voting/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="older-daos"/);
  assert.match(app, /listDaos\(\{ provider: provider\(net\), address, start: older \? state\.daosFrom\.from : 0n, limit: 50 \}\)/);
  assert.match(app, /state\.daosFrom = list\.length === 50 && list\.at\(-1\)\.id > 1n \? \{ net, address, from: list\.at\(-1\)\.id - 1n \}/);
  assert.match(app, /one of your wallets/);
});

test('the top line says it is not on mainnet yet, and changes by itself once the shared DAO contract is listed', () => {
  const app = readFileSync(new URL('../../../site/dao-voting/app.js', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../../../site/dao-voting/index.html', import.meta.url), 'utf8');
  assert.match(html, /id="where"[^>]*>🧪 <strong>Practice only for now\.<\/strong> Token votes are not open on Koinos mainnet yet\./);
  assert.match(app, /if \(DEPLOYMENTS\.mainnet\) \{[^}]*\$\('where'\)\.textContent = 'Votes are recorded on Koinos mainnet\./);
});
