// The multisig page and its build wiring: safe and complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BUILT_CODE, TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page: pinned local scripts only, the import map hash matches, no key or seed fields', () => {
  const html = read('site/multisig/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  const inline = html.match(/<script type="importmap">([^<]*)<\/script>/)[1];
  assert.ok(csp.includes(`'sha256-${createHash('sha256').update(inline).digest('base64')}'`));
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.doesNotMatch(html, /type="password"|private key"|seed phrase"|mnemonic/i);
  assert.ok(html.indexOf('lib/long/index.js') < html.indexOf('lib/koilib/koinos.min.js'));
});

test('the page shows data only as text, imports only this repo\'s code, and checks the code it uploads', () => {
  const app = read('site/multisig/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) if (m[1] !== '../assets/wallet.js') assert.match(m[1], /^(koilib|\.\.\/assets\/(errors|setup-help)\.js|\.\.\/lib\/tools\/(multisig|token-lock|koilib-fixes)\/src\/.+|\.\.\/lib\/tools\/kit\/src\/link-node\.js)$/); // the shared wallet connection
  assert.match(app, /await sha256Hex\(bytes\) !== TEMPLATE_SHA256/);
  assert.match(app, /!read\.sealed \|\| !read\.proven\) throw/, 'a multisig without its safety switches or its set-up proof is refused');
  assert.match(app, /state\.built\.oneWay && !\$\('confirm'\)\.checked/);
  assert.doesNotMatch(app, /Serializer|new Contract/, 'decoding only through the tool code, with built-in ABIs');
});

test('the site build copies the tool code and the built template; a publish builds it', () => {
  assert.ok(TOOL_SOURCES.includes('tools/multisig/src'));
  assert.deepEqual(BUILT_CODE.find(([from]) => from.startsWith('tools/multisig/')), ['tools/multisig/contract/build/multisig.wasm', 'multisig/multisig.wasm']);
  assert.match(read('.gitignore'), /^tools\/multisig\/contract\/build\/$/m);
  const pages = publishCommands().join('\n');
  assert.ok(pages.indexOf('npm run build:multisig-contract') > 0);
  assert.ok(pages.indexOf('npm run build:multisig-contract') < pages.indexOf('npm run build:site'));
  assert.ok(fullCheckRunsScript('test:multisig'), 'npm run full-check runs test:multisig');
});

test('mainnet: set-up refuses an address with a block-producing key, and opening a shared wallet shows one as danger', () => {
  const lib = readFileSync(new URL('../src/multisig.js', import.meta.url), 'utf8');
  const setup = lib.slice(lib.indexOf('export async function setupMultisig'), lib.indexOf('export async function sendAction'));
  const at = setup.indexOf('await assertNoBlockKey(provider, wallet, { network, unclearIsFine: true })');
  assert.ok(at > 0 && at < setup.indexOf('sendSetup('), 'checked before anything is signed');
  const page = readFileSync(new URL('../../../site/multisig/app.js', import.meta.url), 'utf8');
  assert.match(page, /await showAllowances\(\);\s*await showBlockKey\(\);/);
  assert.match(page, /if \(!await hasBlockKey\(conn\(\)\.provider, wallet\)\) return;[\s\S]{0,60}level-danger/);
  assert.match(page, /Could not check whether this wallet\\'s address has a block-producing key/);
});
