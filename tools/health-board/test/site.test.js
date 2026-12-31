// The health board's page, node list and workflow: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAINNET_CHAIN_ID, validateNodeList } from '../src/health.js';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { ciFilesPresent, publishCommands, fullCheckRunsScript } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the shipped node list is valid, mainnet, https only', () => {
  const list = JSON.parse(read('site/health-board/nodes.json'));
  assert.deepEqual(validateNodeList(list), []);
  assert.equal(list.chainId, MAINNET_CHAIN_ID);
  assert.ok(list.nodes.some((n) => n.url === 'https://api.koinos.io'));
});

test('the page loads only its own code, needs no eval, and has no key or seed fields', () => {
  const html = read('site/health-board/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /form-action 'none'/);
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  assert.doesNotMatch(html, /type="password"|private key|seed phrase"/i);
  assert.ok(TOOL_SOURCES.includes('tools/health-board/src'));
});

test('the page shows data only as text', () => {
  const app = read('site/health-board/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  // Every import is this repo's own code.
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) assert.match(m[1], /^(\.\.\/lib\/tools\/(health-board|kit)\/src\/|\.\.\/assets\/(copy|stack-table)\.js$)/);
});

test('the generated data folder is git-ignored', () => {
  assert.match(read('.gitignore'), /^site\/health-board\/data\/$/m);
});

test('no CI and no publish step runs it: the check runs by hand, as docs/ops/data-refresh.md says', () => {
  // GitHub's terms (2026-12-10): Actions here only test and publish this repo's own code, so nothing reads mainnet on a timer.
  assert.deepEqual(ciFilesPresent(), [], 'no CI file');
  assert.doesNotMatch(publishCommands().join('\n'), /npm\ run\ health\-board/, 'a publish step');
  assert.match(read('docs/ops/data-refresh.md'), /npm\ run\ health\-board/);
});

test('npm run full-check runs the end-to-end test', () => {
  assert.ok(fullCheckRunsScript('test:health-board'), 'npm run full-check runs it');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['test:health-board'], 'node --test tools/health-board/e2e/health-board.e2e.js');
  assert.equal(pkg.scripts['health-board'], 'node tools/health-board/src/cli.js');
});
