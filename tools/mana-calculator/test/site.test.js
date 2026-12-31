// The Mana calculator's page and workflow step: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { ciFilesPresent, publishCommands, fullCheckRunsScript } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page loads only its own code, talks only to mainnet nodes, has no key or seed fields', () => {
  const html = read('site/mana-calculator/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.koinos\.io https:\/\/api\.koinosblocks\.com;/);
  assert.match(csp, /form-action 'none'/);
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  assert.doesNotMatch(html, /type="password"|private key|seed phrase"/i);
  assert.ok(TOOL_SOURCES.includes('tools/mana-calculator/src'));
});

test('the page shows data only as text and imports only this repo\'s code', () => {
  const app = read('site/mana-calculator/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) assert.match(m[1], /(^\.\.\/lib\/tools\/mana-calculator\/src\/)|^\.\.\/assets\/errors\.js$/);
});

test('the library is read only and has no Node-only imports where the browser uses it', () => {
  for (const f of ['mana.js', 'chain.js', 'costs.js', 'measure.js']) {
    const src = read(`tools/mana-calculator/src/${f}`);
    assert.doesNotMatch(src, /from 'node:/, f);
    assert.doesNotMatch(src, /submit_transaction|signTransaction|privateKey/, f);
  }
});

test('the generated data folder is git-ignored', () => {
  assert.match(read('.gitignore'), /^site\/mana-calculator\/data\/$/m);
});

test('no CI and no publish step runs it: the check runs by hand, as docs/ops/data-refresh.md says', () => {
  // GitHub's terms (2026-12-10): Actions here only test and publish this repo's own code, so nothing reads mainnet on a timer.
  assert.deepEqual(ciFilesPresent(), [], 'no CI file');
  assert.doesNotMatch(publishCommands().join('\n'), /npm\ run\ mana\-costs/, 'a publish step');
  assert.match(read('docs/ops/data-refresh.md'), /npm\ run\ mana\-costs/);
});

test('npm run full-check runs the end-to-end test', () => {
  assert.ok(fullCheckRunsScript('test:mana-calculator'), 'npm run full-check runs it');
});
