// The public node list page and its published file: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page loads only its own code and has no key or seed fields', () => {
  const html = read('site/rpc-nodes/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /form-action 'none'/);
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  assert.doesNotMatch(html, /type="password"|private key|seed phrase"/i);
  assert.ok(TOOL_SOURCES.includes('tools/rpc-nodes/src'));
});

test('the page shows data only as text and uses the health board list, not a copy', () => {
  const app = read('site/rpc-nodes/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^\.\.\/lib\/tools\/(rpc-nodes|health-board)\/src\//);
  assert.match(app, /\.\.\/health-board\/nodes\.json/);
});

test('the scheduled check publishes the ranked file; the generated folder is git-ignored', () => {
  assert.match(read('.github/workflows/pages.yml'), /--rpc-out site\/rpc-nodes\/data\/rpc-nodes\.json/);
  assert.match(read('.gitignore'), /^site\/rpc-nodes\/data\/$/m);
  assert.match(read('tools/health-board/src/cli.js'), /buildRpcNodes/);
});

test('the e2e test has an npm script and a CI job', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['test:rpc-nodes'], /rpc-nodes\.e2e\.js/);
  assert.match(read('.github/workflows/ci.yml'), /npm run test:rpc-nodes/);
});

test('review fix: app builders are pointed to TimeoutProvider, not a plain koilib Provider', () => {
  for (const file of ['site/rpc-nodes/index.html', 'tools/rpc-nodes/README.md']) {
    const text = read(file);
    assert.match(text, /new TimeoutProvider\(urls\)/, file);
    assert.doesNotMatch(text, /new Provider\(urls\)/, file);
  }
});
