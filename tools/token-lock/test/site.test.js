// The token lock page and its build wiring: safe and complete.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BUILT_CODE, TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page: pinned local scripts only, the import map hash matches, no key or seed fields', () => {
  const html = read('site/token-lock/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  const inline = html.match(/<script type="importmap">([^<]*)<\/script>/)[1];
  assert.ok(csp.includes(`'sha256-${createHash('sha256').update(inline).digest('base64')}'`));
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.doesNotMatch(html, /type="password"|private key"|seed phrase"|mnemonic/i);
  assert.ok(html.indexOf('lib/long/index.js') < html.indexOf('lib/koilib/koinos.min.js'));
});

test('the page shows data only as text, imports only this repo\'s code, and checks the code it uploads', () => {
  const app = read('site/token-lock/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (m[1] !== '../assets/wallet.js') assert.match(m[1], /^(koilib|\.\.\/lib\/tools\/(token-lock|token-launch|koilib-fixes)\/src\/.+|\.\.\/assets\/(errors|setup-help)\.js|\.\.\/lib\/tools\/kit\/src\/link-node\.js)$/); // the shared wallet connection
  assert.match(app, /await sha256Hex\(bytes\) !== TEMPLATE_SHA256/);
  assert.match(app, /!read\.sealed \|\| !read\.proven\) throw/, 'a token lock without its safety switches or its set-up proof is refused');
  assert.match(app, /state\.built\.oneWay && !\$\('confirm'\)\.checked/);
});

test('the site build copies the tool code and the built template; a publish builds it', () => {
  assert.ok(TOOL_SOURCES.includes('tools/token-lock/src'));
  assert.deepEqual(BUILT_CODE.find(([from]) => from.startsWith('tools/token-lock/')), ['tools/token-lock/contract/build/token-lock.wasm', 'token-lock/token-lock.wasm']);
  assert.match(read('.gitignore'), /^tools\/token-lock\/contract\/build\/$/m);
  const pages = publishCommands().join('\n');
  assert.ok(pages.indexOf('npm run build:token-lock-contract') > 0);
  assert.ok(pages.indexOf('npm run build:token-lock-contract') < pages.indexOf('npm run build:site'));
  assert.ok(fullCheckRunsScript('test:token-lock'), 'npm run full-check runs test:token-lock');
});
