// The portfolio page: read only, text only, links only to this site and one explorer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/portfolio/index.html');
const app = read('site/portfolio/app.js');
const lib = read('tools/portfolio/src/portfolio.js');

test('the page and the library show chain data as text only, and have no key or seed fields', () => {
  const goals = read('tools/portfolio/src/goals.js');
  for (const code of [app, lib, goals]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|submit_transaction|kondor|sessionStorage/i);
  }
  assert.doesNotMatch(lib, /localStorage/i);
  assert.doesNotMatch(goals, /localStorage/i);
  // One goal (a name and a number) is the only thing the page stores.
  assert.match(app, /keep\(GOAL_STORAGE_KEY, /);
  assert.equal([...app.matchAll(/localStorage\.setItem\(/g)].length, 1, 'one guarded place saves');
  assert.doesNotMatch(app, /keep\((?!GOAL_STORAGE_KEY, |NOT_SPAM_KEY, |key, text\))/, 'only the goal and the Not junk picks');
  assert.match(goals, /koinos-tools\.portfolio-goal/);
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 6);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
  assert.match(page, /Prices are a guide, not advice/);
});

test('scripts come from this site only, with no inline script, no eval and no koilib', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
});

test('links: only this project on the page; explorer links are fixed, encoded, and only on mainnet', () => {
  const hosts = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of hosts) assert.equal(host, 'github.com', host);
  assert.match(app, /https:\/\/koinosscan\.com\/address\/\$\{encodeURIComponent\(address\)\}/);
  assert.match(app, /rel: 'noopener noreferrer'/);
  assert.match(app, /if \(onMainnet\) tokenCell\.append\(el\('a'/);
});

test('nodes: mainnet is the official node, local is the kit on this computer', () => {
  assert.match(app, /url: 'https:\/\/api\.koinos\.io'/);
  assert.match(app, new RegExp(`url: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}'`));
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  assert.ok(imports.length >= 5);
  for (const dir of ['tools/portfolio/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('the library imports only dependency-free files of this repo', () => {
  const imports = [...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1]);
  for (const file of imports) {
    if (file === './spam.js') {
      assert.doesNotMatch(read('tools/portfolio/src/spam.js'), /^import /m, file);
      continue;
    }
    assert.match(file, /^\.\.\/\.\.\/[a-z-]+\/src\/[a-z-]+\.js$/, file);
    assert.doesNotMatch(read(`tools/${file.replace('../../', '')}`), /from '(koilib|kondor-js|node:)/, file);
  }
});
