// The contract diff page: wired correctly and safe.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { TOOL_SOURCES } from '../../../scripts/build-site.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page loads only its own code, talks only to the mainnet node, has no key or seed fields', () => {
  const html = read('site/contract-diff/index.html');
  const csp = html.match(/Content-Security-Policy" content="([^"]+)"/)[1];
  assert.match(csp, /script-src 'self';/);
  assert.doesNotMatch(csp, /unsafe/);
  assert.match(csp, /connect-src 'self' https:\/\/api\.koinos\.io;/);
  for (const m of html.matchAll(/<script[^>]*src="([^"]+)"/g)) assert.ok(!/^https?:/.test(m[1]), m[1]);
  assert.doesNotMatch(html, /type="password"|private key|seed phrase"/i);
  for (const dir of ['tools/contract-diff/src', 'tools/abi-registry/src', 'tools/upgrade-transparency/src']) assert.ok(TOOL_SOURCES.includes(dir), dir);
});

test('the page shows data only as text and imports only this repo\'s code', () => {
  const app = read('site/contract-diff/app.js');
  assert.doesNotMatch(app, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function/);
  for (const m of app.matchAll(/from '([^']+)'/g)) assert.match(m[1], /(^\.\.\/lib\/tools\/contract-diff\/src\/)|^\.\.\/assets\/errors\.js$|^\.\.\/lib\/tools\/contract-audit\/src\/lookup\.js$/);
});

test('chain ABIs are only checked as data, never decoded with', () => {
  const src = read('tools/contract-diff/src/diff.js');
  assert.doesNotMatch(src, /from 'node:|koilib|Serializer|decodeCall|decodeEvent|encodeCall|submit_transaction/);
});

test('CI runs the end-to-end test', () => {
  assert.match(read('.github/workflows/ci.yml'), /run: npm run test:contract-diff/);
});
