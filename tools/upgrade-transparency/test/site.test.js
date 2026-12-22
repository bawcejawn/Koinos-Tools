// The contract upgrades web page: safe to show chain and file data, read only, and in the hub.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/upgrade-transparency/index.html');
const app = read('site/upgrade-transparency/app.js');
const lib = read('tools/upgrade-transparency/src/upgrades.js');
const registry = JSON.parse(read('site/tools.json'));
const watchlist = JSON.parse(read('site/upgrade-transparency/watchlist.json'));

test('chain and file data are shown as text only; no wallet, keys or signing', () => {
  for (const code of [app, lib, read('tools/upgrade-transparency/src/recheck.js')]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|sendTransaction|submit_transaction|kondor|localStorage|sessionStorage/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  assert.doesNotMatch(page, /seed phrase|private key|mnemonic/i);
  // Only https links become clickable, opened safely.
  assert.match(app, /if \(!isWebLink\(url\)\) return document\.createTextNode\(text\)/);
  assert.match(app, /rel: 'noopener noreferrer'/);
  assert.match(lib, /u\.protocol === 'https:'/);
});

test('the node reader only knows read calls', () => {
  const methods = lib.match(/export const READ_METHODS = \[([\s\S]*?)\]/)[1].match(/'[^']+'/g).map((m) => m.slice(1, -1));
  assert.deepEqual(methods, ['chain.get_chain_id', 'chain.invoke_system_call', 'account_history.get_account_history', 'transaction_store.get_transactions_by_id', 'block_store.get_blocks_by_id']);
  assert.match(lib, /if \(!READ_METHODS\.includes\(method\)\) throw/);
});

test('scripts come only from this site, and the page may only talk to itself and the public nodes', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.koinos\.io https:\/\/api\.koinosblocks\.com;/);
  assert.match(csp, /base-uri 'none'/);
  assert.match(app, /const MAINNET_NODE = 'https:\/\/api\.koinos\.io';/);
  assert.match(app, /from '\.\.\/lib\/tools\/upgrade-transparency\/src\/upgrades\.js'/);
  assert.match(read('scripts/build-site.js'), /'tools\/upgrade-transparency\/src'/);
});

test('the demo buttons are watched contracts, and the data file addresses on the page are the real Pages addresses', () => {
  const demos = [...page.matchAll(/data-demo="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(demos.length, 2);
  for (const d of demos) assert.ok(watchlist.contracts.some((c) => c.address === d), d);
  assert.match(page, /<pre id="notices-url">https:\/\/koinos-tools\.pages\.dev\/upgrade-transparency\/notices\.json<\/pre>/);
  assert.match(page, /<pre id="watchlist-url">https:\/\/koinos-tools\.pages\.dev\/upgrade-transparency\/watchlist\.json<\/pre>/);
  assert.match(page, /<pre id="recheck-cmd">npm run upgrades:recheck<\/pre>/);
  assert.ok(JSON.parse(read('package.json')).scripts['upgrades:recheck']);
});

test('the hub lists this tool as live, pointing at this page', () => {
  const entry = registry.tools.find((t) => t.id === 'upgrade-transparency');
  assert.equal(entry.status, 'live');
  assert.equal(entry.page, 'upgrade-transparency');
});

test('the page explains each "who can change it" label once, and groups contracts', () => {
  for (const label of ['Governance vote', 'Sealed', 'Own rules', 'Owner key']) {
    assert.match(page, new RegExp(`<span class="badge[^"]*">${label}</span>`), `legend: ${label}`);
    assert.match(app, new RegExp(`text: '${label}'`), `badge: ${label}`);
  }
  assert.match(app, /key: 'app'[\s\S]*key: 'system'[\s\S]*key: 'token'.*folded: true/);
  // Every watched contract falls into a shown group.
  for (const c of watchlist.contracts) assert.ok(['app', 'system', 'token'].includes(c.group), c.name);
  // Addresses are shortened on cards, with the full one in the Copy button and tooltip.
  assert.match(app, /title: c\.address, text: shortAddr\(c\.address\)/);
});

test('a contract with more than one upload links to the contract diff page instead of repeating it', () => {
  assert.match(app, /if \(found\.uploads\.length > 1\) \{\s+const diff = new URL\('\.\.\/contract-diff\/', location\.href\);\s+diff\.searchParams\.set\('a', address\);/);
  // the address was checked before anything was read
  assert.match(app, /if \(!KOINOS_ADDRESS\.test\(address\)\)/);
});

test('a sealed contract says so: BUN and FLOUR refuse every upload, by the code we read', async () => {
  const { sealedCodes, sealedFile } = await import('../../contract-audit/src/lookup.js');
  const { upgradeRule } = await import('../src/upgrades.js');
  const small = JSON.parse(read('site/known-contracts/sealed-codes.json'));
  assert.deepEqual(small, sealedFile(JSON.parse(read('site/known-contracts/code-audit.json'))), 'run npm run contract-audit -- repower');
  const codes = sealedCodes(small);
  assert.equal(sealedCodes({ ...small, standard: 'x' }).size, 0, 'a damaged file seals nothing');
  assert.equal(sealedCodes(null).size, 0);
  for (const name of ['BUN', 'FLOUR']) {
    const c = watchlist.contracts.find((x) => x.name.includes(name) && x.group === 'token');
    assert.ok(c, name);
    assert.ok(codes.has(c.known.codeSha256), name);
    assert.equal(upgradeRule({ exists: true, system: false, flags: c.known.flags }, { sealed: true }).level, 'sealed');
  }
  assert.match(app, /\(await sealed\)\.has\(state\.codeSha256\)/);
  assert.doesNotMatch(app, /code-audit\.json/, 'the whole audit is over 600 KB: too heavy for this page');
});

test('checking a contract comes first, a link can open one, and the list says in one line if anything changed', () => {
  const at = (text) => page.indexOf(text);
  assert.ok(at('<h2>Check a contract</h2>') < at('<h2>Watched contracts') && at('<h2>Watched contracts') < at('<h2>Announced upgrades</h2>'));
  assert.match(page, /id="watch-summary"/);
  assert.match(app, /URLSearchParams\(location\.search\)\.get\('address'\)/);
  assert.match(app, /fetchFn: backupFetch\(\)/);
});
