// The token holders page: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';
import { fullCheckRunsScript } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page loads only its own code, needs no eval, and has no key or seed fields', () => {
  const html = read('site/token-holders/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /form-action 'none'/);
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  assert.doesNotMatch(html, /type="password"|private key"|seed phrase"/i);
  assert.ok(TOOL_SOURCES.includes('tools/token-holders/src'));
});

test('the page shows chain data only as text, and only imports this repo\'s code', () => {
  const app = read('site/token-holders/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) if (!['../assets/dom.js', '../assets/node-choice.js'].includes(m[1])) assert.match(m[1], /(^\.\.\/lib\/tools\/[a-z-]+\/src\/[a-z-]+\.js$)|^\.\.\/assets\/(errors|token-picker|stack-table)\.js$/);
  // It never signs or sends.
  assert.doesNotMatch(app, /kondor|signTransaction|sendTransaction|submit_transaction/);
});

test('a link naming another node does not read from it by itself', () => {
  const app = read('site/token-holders/app.js');
  assert.match(app, /if \(ownNode\) say\(/);
});

test('the reader code only calls read methods', () => {
  const src = read('tools/token-holders/src/holders.js');
  for (const m of src.matchAll(/rpc\(url, '([a-z_.]+)'/g)) {
    assert.match(m[1], /^(chain\.(get_chain_id|read_contract)|account_history\.get_account_history|transaction_store\.get_transactions_by_id|block_store\.get_blocks_by_id)$/);
  }
});

test('the progress folder is git-ignored, and full-check runs the end-to-end test', () => {
  assert.match(read('.gitignore'), /^tools\/token-holders\/holders-data\/$/m);
  assert.ok(fullCheckRunsScript('test:token-holders'), 'npm run full-check runs it');
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['test:token-holders'], 'node --test tools/token-holders/e2e/token-holders.e2e.js');
  assert.equal(pkg.scripts['token-holders'], 'node tools/token-holders/src/cli.js');
});

test('the supply bar: four parts that add up to 1, never below 0, from odd numbers too', () => {
  const src = readFileSync(new URL('../../../site/token-holders/app.js', import.meta.url), 'utf8');
  const body = src.slice(src.indexOf('export function shareParts'), src.indexOf('function shareBar'));
  const shareParts = new Function(`${body.replace('export ', '')}; return shareParts;`)();
  const parts = shareParts({ top1: 0.2, top10: 0.5, top100: 0.8 });
  assert.deepEqual(parts.map((p) => p.label), ['Largest holder', 'Next 9', 'Next 90', 'Everyone else']);
  assert.ok(Math.abs(parts.reduce((a, p) => a + p.share, 0) - 1) < 1e-9);
  for (const odd of [{ top1: 2, top10: -1, top100: 'x' }, {}]) {
    const p = shareParts(odd);
    assert.ok(p.every((x) => x.share >= 0 && x.share <= 1));
    assert.ok(Math.abs(p.reduce((a, x) => a + x.share, 0) - 1) < 1e-9);
  }
  assert.match(src, /seg\.style\.width = /, 'widths set through the style object (the page CSP blocks style attributes)');
});
