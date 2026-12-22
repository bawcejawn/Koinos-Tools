import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BUNDLES, TOOL_SOURCES, buildSite } from '../../../scripts/build-site.js';
import { MAINNET_CHAIN_ID as KIT_MAINNET } from '../../local-chain/src/local-chain.js';
import { DEFAULTS } from '../../local-chain/src/local-chain.js';
import { MAINNET_CHAIN_ID, MAINNET_TOKENS, NETWORKS, isAddress, parseAddressList, parseNodeUrl } from '../src/allowances.js';
import { publishCommands, fullCheckRunsScript } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const rootPath = fileURLToPath(root);
const read = (path) => readFileSync(new URL(path, root), 'utf8');
const page = read('site/allowances/index.html');
const app = read('site/allowances/app.js');

test('the page shows chain data as text only, and has no key or seed fields', () => {
  for (const code of [app, read('tools/allowances/src/allowances.js'), read('site/assets/koilib-global.js')]) {
    assert.doesNotMatch(code, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  }
  assert.doesNotMatch(page, /type="password"|<iframe|<form/i);
  const fields = [...page.matchAll(/<(input|textarea|label)\b[^>]*>([^<]*)/g)].map((m) => m[0]);
  assert.ok(fields.length >= 5);
  for (const field of fields) assert.doesNotMatch(field, /key|seed|phrase|password|mnemonic|secret|wif/i, field);
  assert.doesNotMatch(app, /privateKey|getPrivateKey|localStorage|sessionStorage/);
  assert.match(page, /never asks for a private key or seed phrase/);
});

test('every script comes from this site, in the right order, and the CSP allows nothing else', () => {
  const srcs = [...page.matchAll(/<script[^>]*src="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(srcs, ['../lib/long/index.js', '../lib/koilib/koinos.min.js', '../lib/kondor-js/kondor.min.js', 'app.js', '../assets/copy.js', '../assets/wallet.js']);
  const csp = page.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self' 'unsafe-eval' 'sha256-[^']+'(;|$)/); // unsafe-eval: koilib's protobufjs builds its coders with Function()
  assert.match(csp, /base-uri 'none'/);
  assert.match(csp, /form-action 'none'/);
  // The only inline script is the import map, allowed by its exact hash.
  const inline = [...page.matchAll(/<script(?![^>]*src=)[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  assert.equal(inline.length, 1);
  const hash = createHash('sha256').update(inline[0]).digest('base64');
  assert.ok(csp.includes(`'sha256-${hash}'`), 'the CSP hash does not match the import map');
  assert.deepEqual(JSON.parse(inline[0]), { imports: { koilib: '../assets/koilib-global.js' } });
});

test('the page links only to the real Kondor extension and to this project', () => {
  const links = [...page.matchAll(/href="(https?:[^"]+)"/g)].map((m) => new URL(m[1]).hostname);
  for (const host of links) assert.ok(['chromewebstore.google.com', 'github.com'].includes(host), host);
  for (const m of page.matchAll(/chromewebstore\.google\.com\/detail\/([^"]+)"/g)) {
    assert.equal(m[1], 'kondor/ghipkefkpgkladckmlmdnadmcchefhjl');
  }
});

test('networks: mainnet is the official node with KOIN and VHP; local is this computer only', () => {
  assert.equal(MAINNET_CHAIN_ID, KIT_MAINNET);
  assert.deepEqual(NETWORKS.mainnet.rpc, ['https://api.koinos.io']);
  assert.deepEqual(NETWORKS.mainnet.knownTokens, MAINNET_TOKENS.map((t) => t.address));
  for (const t of MAINNET_TOKENS) assert.ok(isAddress(t.address), t.symbol);
  assert.deepEqual(NETWORKS.local.rpc, [`http://127.0.0.1:${DEFAULTS.rpcPort}`]);
  assert.equal(NETWORKS.local.network, 'test');
});

test('typed node addresses and token lists are checked', () => {
  assert.equal(parseNodeUrl(' https://node.example/rpc '), 'https://node.example/rpc');
  assert.equal(parseNodeUrl('http://127.0.0.1:8280'), 'http://127.0.0.1:8280/');
  for (const bad of ['javascript:alert(1)', 'ftp://x', 'node.example', 'https://user:pw@node.example']) {
    assert.throws(() => parseNodeUrl(bad), TypeError, bad);
  }
  const [a, b] = MAINNET_TOKENS.map((t) => t.address);
  const parsed = parseAddressList(`${a}\n${b}, ${a} <b>x</b>`);
  assert.deepEqual(parsed.addresses, [a, b]);
  assert.deepEqual(parsed.invalid, ['<b>x</b>']);
  assert.throws(() => parseAddressList(`${a} ${b}`, { max: 1 }), /at most 1/);
});

test('build-site copies the pinned bundles with their licenses, and the tool code unchanged', (t) => {
  const out = mkdtempSync(join(tmpdir(), 'site-lib-'));
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const pkg = JSON.parse(read('package.json'));
  for (const [name, version] of BUNDLES) assert.equal(pkg.dependencies[name], version, `${name} must be pinned to ${version} in package.json`);
  const copied = buildSite({ out });
  for (const [name] of BUNDLES) assert.ok(copied.includes(`${name}/LICENSE`), `${name} license`);
  for (const source of TOOL_SOURCES) {
    for (const file of readdirSync(join(rootPath, source)).filter((f) => f.endsWith('.js'))) {
      assert.equal(readFileSync(join(out, source, file), 'utf8'), readFileSync(join(rootPath, source, file), 'utf8'));
    }
  }
  // Every file the page loads exists after the build.
  for (const src of ['long/index.js', 'koilib/koinos.min.js', 'kondor-js/kondor.min.js', 'tools/allowances/src/allowances.js']) {
    assert.ok(statSync(join(out, src)).size > 0, src);
  }
  // The page imports the built copies, which import each other with the repo's own relative paths.
  assert.match(app, /from '\.\.\/lib\/tools\/allowances\/src\/allowances\.js'/);
  assert.match(read('tools/allowances/src/allowances.js'), /from '\.\.\/\.\.\/koilib-fixes\/src\/index\.js'/);
});

test('site/lib is generated, ignored by git, and built before publishing', () => {
  assert.match(read('.gitignore'), /^site\/lib\/$/m);
  const pages = publishCommands().join('\n');
  assert.match(pages, /npm run build:site/);
  assert.ok(pages.indexOf('npm run build:site') < pages.length);
  assert.match(read('scripts/serve.js'), /buildSite\(\)/);
});

test('package.json runs the end-to-end test, including the browser test, and full-check runs it', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['test:allowances'], 'node --test tools/allowances/e2e/allowances.e2e.js');
  assert.match(pkg.devDependencies.playwright, /^\d+\.\d+\.\d+$/);
  assert.ok(fullCheckRunsScript('test:allowances'), 'npm run full-check runs it');
});

test('the README documents every export', async () => {
  const readme = read('tools/allowances/README.md');
  const api = await import('../src/allowances.js');
  for (const name of Object.keys(api)) {
    if (['explainError'].includes(name)) continue;
    assert.ok(readme.includes(`\`${name}`), `README is missing ${name}`);
  }
});

test('item 75: approval email alerts are off the site, so the page offers none (GitHub timers, 2026-12-10; removed 2026-12-16)', () => {
  const html = readFileSync(new URL('../../../site/allowances/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /id="approval-alert"/);
  assert.match(html, /There are no email alerts for new approvals/);
  assert.doesNotMatch(readFileSync(new URL('../../../site/allowances/app.js', import.meta.url), 'utf8'), /event-recipes/);
});

test('the page says approvals are not the wallet\'s "connected sites" list (Carl, 2026-12-09)', () => {
  const html = readFileSync(new URL('../../../site/allowances/index.html', import.meta.url), 'utf8');
  const what = html.slice(html.indexOf('<h2>What it is</h2>'), html.indexOf('<h2>Why it matters</h2>'));
  assert.match(what, /Not the same as “connected sites”/);
  assert.match(what, /stay until you cancel them here/);
});

test('the report button wakes up again after a check, and spenders are named from this site\'s own lists', () => {
  const setBusy = app.slice(app.indexOf('function setBusy'), app.indexOf('// Which node'));
  assert.match(setBusy, /el\.report\.querySelectorAll\('button'\)/);
  assert.match(app, /describeSpender/);
  assert.match(page, /connect-src 'self' https:\/\/api\.koinos\.io/);
});
