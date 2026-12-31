// The governance page and the scheduled check: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript, ciFilesPresent, publishCommands } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page loads only its own code, needs no eval, and has no key or seed fields', () => {
  const html = read('site/governance/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /form-action 'none'/);
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  assert.doesNotMatch(html, /<input|<textarea|type="password"/i);
  assert.ok(TOOL_SOURCES.includes('tools/governance/src'));
});

test('the page shows data only as text and imports only this repo\'s code', () => {
  const app = read('site/governance/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) assert.match(m[1], /^(\.\.\/lib\/tools\/(governance|health-board)\/src\/|\.\.\/assets\/(copy|errors)\.js$)/);
  assert.match(app, /export function proposalAnchor/);
  // It uses the health board's checked node list, not a copy of its own.
  assert.match(app, /\.\.\/health-board\/nodes\.json/);
});

test('no CI and no publish step runs it: the check runs by hand, as docs/ops/data-refresh.md says', () => {
  // GitHub's terms (2026-12-10): Actions here only test and publish this repo's own code, so nothing reads mainnet on a timer.
  assert.deepEqual(ciFilesPresent(), [], 'no CI file');
  assert.doesNotMatch(publishCommands().join('\n'), /npm\ run\ governance/, 'a publish step');
  assert.match(read('docs/ops/data-refresh.md'), /npm\ run\ governance/);
});

test('the e2e test has an npm script and a CI job; the test contract is pinned and git-ignored', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['test:governance'], /governance\.e2e\.js/);
  assert.ok(fullCheckRunsScript('test:governance'), 'npm run full-check runs test:governance');
  assert.match(read('.gitignore'), /^tools\/governance\/contract\/build\/$/m);
  assert.match(read('tools/governance/contract/wasm.sha256'), /^[0-9a-f]{64}\n$/);
  const cpkg = JSON.parse(read('tools/governance/contract/package.json'));
  for (const v of Object.values(cpkg.devDependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, 'exact versions');
  assert.match(read('tools/governance/contract/.npmrc'), /ignore-scripts=true/);
});

test('each proposal card has a safe anchor for its share link', async () => {
  const src = readFileSync(new URL('../../../site/governance/app.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function proposalAnchor'), src.indexOf('// After the list is drawn'));
  const proposalAnchor = new Function(`${body.replace('export ', '')}; return proposalAnchor;`)();
  assert.equal(proposalAnchor('0x1220abCD'), 'proposal-1220abCD');
  assert.equal(proposalAnchor('"><img>'), null);
  assert.equal(proposalAnchor(''), null);
});
