// The KOIN price page: read only, text only, A Few Pools first, built-in message layouts only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/koin-usd-price/index.html');
const app = read('site/koin-usd-price/app.js');
const lib = read('tools/koin-usd-price/src/price.js');

test('the page and the library show chain data as text only, and have no key or seed fields', () => {
  for (const code of [app, lib]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
    assert.doesNotMatch(code, /privateKey|signTransaction|submit_transaction|kondor|localStorage|sessionStorage|Serializer/i);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 8);
  for (const field of fields) assert.doesNotMatch(field, /seed|phrase|password|mnemonic|secret|wif|private/i, field);
  assert.match(page, /never asks for a wallet, a key or a seed phrase/);
});

test('scripts come from this site only, with no inline script', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../assets/copy.js', 'app.js', '../assets/wallet.js']);
  assert.equal([...page.matchAll(/<script(?![^>]*src=)[^>]*>/g)].length, 0);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.doesNotMatch(csp, /unsafe/);
});

test('links: A Few Pools first with a Swap on A Few Pools button, KoinDX second; all open safely', () => {
  const links = [...page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)];
  for (const m of links) assert.ok(['github.com', 'afewpools.com', 'koindx.com'].includes(new URL(m[1]).hostname), m[1]);
  for (const m of links) if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  const results = page.slice(page.indexOf('<section id="results"'), page.indexOf('</section>', page.indexOf('<section id="results"')));
  assert.match(results, /class="button"[^>]*>Swap on A Few Pools</);
  assert.ok(results.indexOf('afewpools.com') < results.indexOf('koindx.com'), 'A Few Pools before KoinDX');
});

test('nodes: mainnet is the official node and reads on open; test chains need pasted contracts and a click', () => {
  const nodes = read('site/assets/node-choice.js'); // the shared node choice
  assert.match(app, /import \{[^}]*\bnodeUrl\b[^}]*\} from '\.\.\/assets\/node-choice\.js'/);
  assert.match(nodes, /url: 'https:\/\/api\.koinos\.io'/);
  assert.match(nodes, new RegExp(`url: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}'`));
  assert.match(page, /id="pools-row" hidden/);
  assert.match(app, /poolsRow\.hidden = ui\.network\.value === 'mainnet'/);
  assert.match(app, /if \(ui\.network\.value === 'mainnet'\) show\(\);\s*$/);
});

test('the library reads only, through the read-only rpc', () => {
  assert.doesNotMatch(lib, /fetch\(/, 'every node call goes through rpc()');
  const methods = [...lib.matchAll(/rpc\(url, '([a-z_.]+)'/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(methods)], ['chain.read_contract']);
});

test('the site build copies the library and everything it imports', () => {
  const imports = [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`);
  for (const dir of ['tools/koin-usd-price/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
  for (const file of [...lib.matchAll(/from '([^']+)'/g)].map((m) => m[1])) {
    assert.match(file, /^(\.\.\/\.\.\/[a-z-]+\/src|\.)\/[a-z-]+\.js$/, file);
    assert.doesNotMatch(read(`tools/${file.replace('../../', '').replace('./', 'koin-usd-price/src/')}`), /from '(koilib|kondor-js|node:)/, file);
  }
});
