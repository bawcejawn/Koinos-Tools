// The health board's page, node list and workflow: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MAINNET_CHAIN_ID, validateNodeList } from '../src/health.js';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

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
  for (const m of app.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^(\.\.\/lib\/tools\/health-board\/src\/|\.\.\/assets\/copy\.js$)/);
});

test('the generated data folder is git-ignored', () => {
  assert.match(read('.gitignore'), /^site\/health-board\/data\/$/m);
});

test('the scheduled check: read only, published with the site, alerts with the least access', () => {
  const yml = read('.github/workflows/pages.yml');
  assert.match(yml, /schedule:\n\s+#[^\n]*\n[^\n]*\n\s+- cron: '13 \* \* \* \*'/); // once an hour (2026-12-10: less GitHub load)
  assert.match(yml, /^permissions:\n {2}contents: read\n/m);
  // The check job may read issues but not write them; it cannot block publishing the site.
  const build = yml.slice(yml.indexOf('\n  build:'), yml.indexOf('\n  deploy:'));
  assert.match(build, /permissions:\n\s+contents: read\n\s+issues: read\n/);
  assert.match(build, /- name: Node health check \(read only\)\n\s+continue-on-error: true/);
  assert.match(build, /npm run health-board -- --out site\/health-board\/data/);
  // Only the alert job can write issues, and it runs no code from the repo (no checkout).
  const alert = yml.slice(yml.indexOf('\n  health-alert:'));
  assert.match(alert, /permissions:\n\s+issues: write\n\s+steps:/);
  assert.doesNotMatch(alert, /actions\/checkout|\bnpm (run|ci|test)|\bnode [a-z./-]+\.js/);
  assert.doesNotMatch(yml, /secrets\./);
  // Scheduled runs skip the full test suite, but pushes to main still run it before publishing.
  assert.match(yml, /test:\n\s+#[^\n]*\n\s+if: github.event_name != 'schedule'/);
});

test('CI runs the end-to-end test', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /run: npm run test:health-board/);
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['test:health-board'], 'node --test tools/health-board/e2e/health-board.e2e.js');
  assert.equal(pkg.scripts['health-board'], 'node tools/health-board/src/cli.js');
});
