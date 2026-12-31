// The public node list page and its published file: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, ciFilesPresent, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the public node list lives on the health board page, which loads only its own code and has no key or seed fields', () => {
  const html = read('site/health-board/index.html');
  assert.match(html, /<script type="module" src="public-list\.js"><\/script>/);
  assert.match(html, /id="public-list"/);
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /form-action 'none'/);
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  assert.doesNotMatch(html, /type="password"|private key|seed phrase"/i);
  assert.ok(TOOL_SOURCES.includes('tools/rpc-nodes/src'));
});

test('the public list code shows data only as text and uses the health board list, not a copy', () => {
  const app = read('site/health-board/public-list.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) assert.match(m[1], /^\.\.\/lib\/tools\/(rpc-nodes|health-board)\/src\//);
  assert.match(app, /loadJson\('nodes\.json'\)/);
  assert.match(app, /\.\.\/rpc-nodes\/data\/rpc-nodes\.json/);
});

test('no overlap: one network health page; the old public list address only points to it, and is not a separate tool', () => {
  const moved = read('site/rpc-nodes/index.html');
  assert.match(moved, /url=\.\.\/health-board\/#public-list/);
  assert.doesNotMatch(moved, /<script/);
  const tools = JSON.parse(read('site/tools.json')).tools;
  assert.ok(!tools.some((t) => t.id === 'rpc-nodes' || t.page === 'rpc-nodes'));
  assert.match(tools.find((t) => t.id === 'health-board').name, /public node list/);
});

test('no CI and no publish step runs it: the check runs by hand, as docs/ops/data-refresh.md says', () => {
  // GitHub's terms (2026-12-10): Actions here only test and publish this repo's own code, so nothing reads mainnet on a timer.
  assert.deepEqual(ciFilesPresent(), [], 'no CI file');
  assert.doesNotMatch(publishCommands().join('\n'), /\-\-rpc\-out\ site\/rpc\-nodes\/data\/rpc\-nodes\.json/, 'a publish step');
  assert.match(read('docs/ops/data-refresh.md'), /\-\-rpc\-out\ site\/rpc\-nodes\/data\/rpc\-nodes\.json/);
});

test('the e2e test has an npm script and a CI job', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['test:rpc-nodes'], /rpc-nodes\.e2e\.js/);
  assert.ok(fullCheckRunsScript('test:rpc-nodes'), 'npm run full-check runs test:rpc-nodes');
});

test('review fix: app builders are pointed to TimeoutProvider, not a plain koilib Provider', () => {
  for (const file of ['site/health-board/index.html', 'tools/rpc-nodes/README.md']) {
    const text = read(file);
    assert.match(text, /new TimeoutProvider\(urls\)/, file);
    assert.doesNotMatch(text, /new Provider\(urls\)/, file);
  }
});
