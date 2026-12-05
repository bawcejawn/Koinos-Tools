// The event alerts page: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES, siteCommit } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page loads only its own code, reads only api.koinos.io, and has no key fields', () => {
  const html = read('site/event-recipes/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.koinos\.io;/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.doesNotMatch(html, /type="password"|private key"|seed phrase"/i);
  assert.ok(TOOL_SOURCES.includes('tools/event-recipes/src'));
});

test('the page builds the workflow as text only', () => {
  const app = read('site/event-recipes/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) assert.match(m[1], /^\.\.\/lib\/tools\/[a-z-]+\/src\/[a-z-]+\.js$/);
  assert.doesNotMatch(app, /kondor|signTransaction|sendTransaction/);
});

test('the site build records its commit (GitHub\'s, or git\'s)', () => {
  assert.equal(siteCommit(undefined, { GITHUB_SHA: 'a'.repeat(40) }), 'a'.repeat(40));
  const local = siteCommit(undefined, {});
  assert.ok(local === null || /^[0-9a-f]{40}$/.test(local));
});

test('scripts and CI', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['event-alert'], 'node tools/event-recipes/src/run.js');
  assert.equal(pkg.scripts['test:event-recipes'], 'node --test tools/event-recipes/e2e/event-recipes.e2e.js');
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /run: npm run test:event-recipes/);
  // The real action, run by GitHub against mainnet, read only, printing only.
  assert.match(ci, /uses: \.\/tools\/event-recipes\n\s+with:\n(\s+[a-z-]+: .+\n)*\s+alert: print/);
});
