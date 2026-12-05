import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MESSAGES } from '../src/index.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page has no scripts, forms or key fields', () => {
  const page = read('site/koilib-fixes/index.html');
  assert.doesNotMatch(page, /<script|<form|<input|<iframe/i);
  assert.match(page, /never asks for a private key/);
  assert.match(page, /href="\.\.\/local-chain\/"/);
});

test('the page quotes the real message text', () => {
  const page = read('site/koilib-fixes/index.html');
  const sentence = MESSAGES.mana_reserved.split('. ').slice(0, 2).join('. ') + '.';
  assert.ok(page.includes(sentence), sentence);
});

test('the README documents every export and the A Few Pools provenance', async () => {
  const readme = read('tools/koilib-fixes/README.md');
  const api = await import('../src/index.js');
  for (const name of ['TimeoutProvider', 'NodeError', 'SubmitUnknownError', 'getMana', 'estimateMana', 'sendWithManaEstimate', 'suggestRcLimit', 'formatMana', 'explainError']) {
    assert.ok(name in api, name);
    assert.ok(readme.includes(`\`${name}`), `README is missing ${name}`);
  }
  assert.match(readme, /A-Few-Pools/);
  assert.match(readme, /b6b59d7b/);
  assert.match(readme, /released those parts under the MIT license/);
});

test('package.json runs the end-to-end test, and CI runs that script', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['test:koilib-fixes'], 'node --test tools/koilib-fixes/e2e/koilib-fixes.e2e.js');
  assert.equal(pkg.dependencies.koilib, '10.0.0', 'the fixes are written for koilib 10.0.0 exactly');
  assert.match(read('.github/workflows/ci.yml'), /npm run test:koilib-fixes/);
});
