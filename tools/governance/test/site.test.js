// The governance page and the scheduled check: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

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
  for (const m of app.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^(\.\.\/lib\/tools\/(governance|health-board)\/src\/|\.\.\/assets\/(copy|errors)\.js$)/);
  // It uses the health board's checked node list, not a copy of its own.
  assert.match(app, /\.\.\/health-board\/nodes\.json/);
});

test('the scheduled check: read only on chain, issues written by a job that runs no repo code', () => {
  const wf = read('.github/workflows/governance.yml');
  assert.match(wf, /^permissions:\n {2}contents: read$/m);
  const [checkJob, issueJob] = wf.split(/\n {2}issues:\n/);
  assert.doesNotMatch(checkJob, /issues: write|contents: write/);
  assert.match(checkJob, /npm run governance --/);
  assert.match(checkJob, /persist-credentials: false/);
  assert.match(issueJob, /issues: write/);
  assert.doesNotMatch(issueJob, /checkout|npm |node /, 'the job that can write issues runs no code from the repo');
  assert.match(issueJob, /github\.event_name != 'pull_request'/);
  assert.match(issueJob, /\^\[0-9\]\+\$/, 'issue numbers are checked before use');
  assert.doesNotMatch(wf, /\$\{\{ *(github\.event|steps\.[^}]*outputs)[^}]*\}\}[^\n]*run:/);
});

test('the e2e test has an npm script and a CI job; the test contract is pinned and git-ignored', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.scripts['test:governance'], /governance\.e2e\.js/);
  assert.match(read('.github/workflows/ci.yml'), /npm run test:governance/);
  assert.match(read('.gitignore'), /^tools\/governance\/contract\/build\/$/m);
  assert.match(read('tools/governance/contract/wasm.sha256'), /^[0-9a-f]{64}\n$/);
  const cpkg = JSON.parse(read('tools/governance/contract/package.json'));
  for (const v of Object.values(cpkg.devDependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, 'exact versions');
  assert.match(read('tools/governance/contract/.npmrc'), /ignore-scripts=true/);
});
