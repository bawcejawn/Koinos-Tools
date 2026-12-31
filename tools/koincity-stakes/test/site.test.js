// The KoinCity stakes page: text only, signing only in the person's own Kondor, built-in message layouts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/koincity-stakes/index.html');
const app = read('site/koincity-stakes/app.js');
const lib = read('tools/koincity-stakes/src/stakes.js');
const actions = read('tools/koincity-stakes/src/actions.js');

test('the page and the library show chain data as text only, and have no key or seed fields', () => {
  for (const code of [app, lib, actions]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|localStorage|sessionStorage|Serializer|abi:/i);
  }
  // The reader never signs; the action code signs only through the wallet it is handed.
  assert.doesNotMatch(lib, /signTransaction|submit_transaction|kondor|Transaction/i);
  assert.match(app, /walletSigner\(address\)/);
  assert.match(app, /Check before you sign|confirm/);
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 6);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.match(page, /never asks for a key or a seed phrase/);
  assert.match(page, /id="confirm"[^>]*hidden/, 'the check-before-you-sign box starts hidden');
});

test('scripts come from this site only, with no inline script', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', '../assets/wallet.js']);
  // The only inline script is the import map, allowed by its hash (same as the allowance checker).
  const inline = [...page.matchAll(/<script(?![^>]*src=)([^>]*)>/g)];
  assert.equal(inline.length, 1);
  assert.match(inline[0][1], /type="importmap"/);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.doesNotMatch(csp, /unsafe-inline/);
});

test('links: A Few Pools and Knode Games only, never the closed KoinCity site; all open safely', () => {
  const links = [...page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)];
  const hosts = links.map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.ok(['github.com', 'afewpools.com', 'knodegames.com'].includes(host), host);
  for (const m of links) if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  assert.doesNotMatch(page, /koincity\.com|afewpools\.com\/koincity\.html|view=koincity/i, 'KoinCity is closed: claims happen on this page');
  const swap = page.indexOf('Swap on A Few Pools');
  assert.ok(swap > 0, 'the swap button');
  assert.match(page, /class="button"[^>]*>Swap on A Few Pools</);
  assert.match(app, /https:\/\/koinosscan\.com\/address\/\$\{encodeURIComponent\(address\)\}/);
  assert.match(app, /onMainnet && token\.address \? el\('a'/);
});

test('nodes: mainnet is the official node, local is the kit; test chains need pasted contract addresses', () => {
  const nodes = read('site/assets/node-choice.js'); // the shared node choice
  assert.match(app, /import \{[^}]*\bnodeUrl\b[^}]*\} from '\.\.\/assets\/node-choice\.js'/);
  assert.match(nodes, /url: 'https:\/\/api\.koinos\.io'/);
  assert.match(nodes, new RegExp(`url: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}'`));
  assert.match(page, /id="contracts-row" hidden/);
  assert.match(app, /contractsRow\.hidden = ui\.network\.value === 'mainnet'/);
});

test('the library reads only, through the read-only rpc', () => {
  assert.doesNotMatch(lib, /fetch\(/, 'every node call goes through rpc()');
  const methods = [...lib.matchAll(/rpc\(url, '([a-z_.]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(methods)], ['chain.read_contract']);
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/koincity-stakes/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
  for (const file of [...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1])) {
    assert.match(file, /^\.\.\/\.\.\/[a-z-]+\/src\/[a-z-]+\.js$/, file);
    assert.doesNotMatch(read(`tools/${file.replace('../../', '')}`), /from '(koilib|kondor-js|node:)/, file);
  }
});

test('KoinCity\'s site is closed (Carl, 2026-12-06): nothing links to it, and claiming happens on our own page, not elsewhere', async () => {
  const { readdirSync, statSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { fileURLToPath } = await import('node:url');
  const site = fileURLToPath(new URL('site/', root));
  const bad = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === 'lib') continue; // the build's copies; their sources are checked below
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(html|js|json|css|md)$/.test(name) && /koincity\.com|afewpools\.com\/(koincity\.html|\?view=koincity)/i.test(readFileSync(path, 'utf8'))) bad.push(path);
    }
  };
  walk(site);
  for (const file of ['tools/token-list/src/merge-found.js', 'tools/koincity-stakes/README.md']) if (/koincity\.com/i.test(read(file))) bad.push(file);
  assert.deepEqual(bad, []);
});
