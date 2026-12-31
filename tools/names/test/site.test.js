// The names page and workflow: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { BUNDLES, TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, ciFilesPresent, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page: pinned local scripts only, the import map hash matches, no key or seed fields', () => {
  const html = read('site/names/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  const inline = html.match(/<script type="importmap">([^<]*)<\/script>/)[1];
  const hash = createHash('sha256').update(inline).digest('base64');
  assert.ok(csp.includes(`'sha256-${hash}'`), 'CSP allows exactly the import map');
  assert.doesNotMatch(csp, /unsafe-inline/);
  assert.match(csp, /form-action 'none'/);
  assert.doesNotMatch(html, /type="password"|private key"|seed phrase"/i);
  assert.ok(TOOL_SOURCES.includes('tools/names/src'));
  assert.ok(BUNDLES.some(([name, version, files]) => name === '@koinosbox/contracts' && version === '3.0.0' && files.includes('assembly/nicknames/nicknames-abi.json')));
});

test('the page shows data only as text, imports only this repo\'s code, and links only safely', () => {
  const app = read('site/names/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) if (!['../assets/wallet.js', '../assets/live.js', '../assets/url-state.js'].includes(m[1])) assert.match(m[1], /^\.\.\/lib\/tools\/(names|koilib-fixes)\/src\//); // the shared wallet connection, which job shows, and keeping it in the address
  assert.match(app, /rel: 'noopener noreferrer'/);
  assert.match(app, /encodeURIComponent\(a\)/);
});

test('mainnet uses only the Koinos Nicknames contract', () => {
  const create = read('tools/names/src/create.js');
  assert.match(create, /network === 'mainnet' && contract !== NICKNAMES_MAINNET/);
});

test('no CI and no publish step runs it: the check runs by hand, as docs/ops/data-refresh.md says', () => {
  // GitHub's terms (2026-12-10): Actions here only test and publish this repo's own code, so nothing reads mainnet on a timer.
  assert.deepEqual(ciFilesPresent(), [], 'no CI file');
  assert.doesNotMatch(publishCommands().join('\n'), /npm\ run\ names:recheck/, 'a publish step');
  assert.match(read('docs/ops/data-refresh.md'), /npm\ run\ names:recheck/);
});

test('npm run full-check runs the end-to-end test', () => {
  assert.ok(fullCheckRunsScript('test:names'), 'npm run full-check runs test:names');
});
