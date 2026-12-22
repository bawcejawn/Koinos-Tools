// The Pay me links page: text only, the wallet signs, the address book is touched in one place,
// built-in token ABI only, scripts from this site only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BUNDLES, TOOL_SOURCES } from '../../../scripts/build-site.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/pay-links/index.html');
const app = read('site/pay-links/app.js');
const request = read('tools/pay-links/src/request.js');
const pay = read('tools/pay-links/src/pay.js');
const code = (text) => text.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');

test('everything from a link, the chain or a person is shown as text', () => {
  for (const c of [app, request, pay]) assert.doesNotMatch(code(c), /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  assert.doesNotMatch(code(app), /createSvgTag|createImgTag|createTableTag|createDataURL/, 'the QR library\'s HTML helpers are never used');
});

test('no key or seed fields; the payment is signed only in the wallet', () => {
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  for (const m of page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)) assert.doesNotMatch(m[0], /seed|phrase|password|mnemonic|secret|wif|private/i, m[0]);
  for (const c of [app, request, pay]) assert.doesNotMatch(code(c), /privateKey|fromWif|fromSeed|Signer\.from/);
  assert.match(app, /walletSigner\(address\)/);
  assert.doesNotMatch(code(request), /koilib/, 'request.js has no dependencies');
  assert.match(pay, /new Serializer\(utils\.tokenAbi\.koilib_types \?\? utils\.tokenAbi\.types\)/, 'built-in token ABI only');
  assert.match(pay, /new Contract\(\{ id: token, abi: utils\.tokenAbi \}\)/);
});

test('the address book is read and written in one place, under its own key; never the guest wallet', () => {
  assert.equal([...code(app).matchAll(/localStorage/g)].length, 1);
  // sessionStorage holds one thing: the payment this tab just sent, through recallMine and rememberMine (pay.js)
  assert.deepEqual([...code(app).matchAll(/(\w+)\(\(\) => window\.sessionStorage,/g)].map((m) => m[1]), ['recallMine', 'rememberMine']);
  assert.equal([...code(app).matchAll(/sessionStorage/g)].length, 2);
  assert.doesNotMatch(code(app), /guest/i);
  assert.match(app, /from '\.\.\/lib\/tools\/address-book\/src\/address-book\.js'/);
});

test('nodes: mainnet is the official node, local is the kit; links outside open safely', () => {
  assert.match(pay, /rpc: 'https:\/\/api\.koinos\.io'/);
  assert.match(pay, new RegExp(`rpc: 'http://127\\.0\\.0\\.1:${DEFAULTS.rpcPort}'`));
  for (const m of page.matchAll(/<a\b[^>]*href="(https?:[^"]+)"[^>]*>/g)) {
    if (!m[1].startsWith('https://github.com/bawcejawn/')) assert.match(m[0], /rel="noopener noreferrer"/, m[0]);
  }
  assert.match(app, /onMainnet|network === 'mainnet'\) box\.append\(el\('a'/, 'explorer link on mainnet only');
});

test('scripts: this site only, koilib through the import map, the QR library pinned and copied by the build', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', '../assets/copy.js', 'app.js', 'qr-any.js', '../assets/wallet.js']);
  assert.ok(BUNDLES.some(([name, version, files]) => name === 'qrcode-generator' && version === '2.0.4' && files.includes('dist/qrcode.mjs')));
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.dependencies?.['qrcode-generator'] ?? pkg.devDependencies?.['qrcode-generator'], '2.0.4', 'pinned exactly');
  assert.match(app, /from '\.\.\/lib\/qrcode-generator\/qrcode\.mjs'/);
});

test('the site build copies the libraries and everything they import', () => {
  const imports = [request, pay].flatMap((lib) => [...lib.matchAll(/from '\.\.\/\.\.\/([^/]+)\/src\/[^']+'/g)].map((m) => `tools/${m[1]}/src`));
  for (const dir of ['tools/pay-links/src', 'tools/address-book/src', ...imports]) assert.ok(TOOL_SOURCES.includes(dir), dir);
});
