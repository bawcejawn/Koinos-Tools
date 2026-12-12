import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MESSAGES } from '../src/index.js';
import { fullCheckRunsScript } from '../../../scripts/test-plan.js';

const root = new URL('../../../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('the page loads only the shared copy script, and has no forms or key fields', () => {
  const page = read('site/koilib-fixes/index.html');
  const scripts = [...page.matchAll(/<script[^>]*>/gi)].map((m) => m[0]);
  assert.deepEqual(scripts, ['<script type="module" src="../assets/copy.js">', '<script type="module" src="../assets/wallet.js">']);
  assert.doesNotMatch(page, /<form|<input|<textarea|<iframe|type="password"/i);
  assert.match(page, /Nothing here ever sees a private key/);
  assert.match(page, /href="\.\.\/local-chain\/"/);
  for (const heading of ['What it is', 'Why it matters', 'How to use it']) assert.ok(page.includes(heading), heading);
});

test('the shared copy script copies text only', () => {
  const copy = read('site/assets/copy.js');
  assert.match(copy, /textContent/);
  assert.doesNotMatch(copy, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(/);
});

test('every Copy button points at a block on the page', () => {
  const page = read('site/koilib-fixes/index.html');
  const targets = [...page.matchAll(/data-copy="([^"]+)"/g)].map((m) => m[1]);
  assert.ok(targets.length >= 3);
  for (const id of targets) assert.match(page, new RegExp(`<pre id="${id}">`), id);
});

test('the install line pins an exact commit, and the import path in the snippets exists', async () => {
  const page = read('site/koilib-fixes/index.html');
  assert.match(page, /npm install gitlab:bawcejawn-group\/koinos-tools#[0-9a-f]{40}</);
  const paths = [...page.matchAll(/from 'koinos-tools\/([^']+)'/g)].map((m) => m[1]);
  assert.ok(paths.length >= 2);
  const api = await import('../src/index.js');
  for (const path of new Set(paths)) assert.equal(path, 'tools/koilib-fixes/src/index.js');
  // deep imports only work while the root package has no "exports" map, and keeps its name
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'koinos-tools');
  assert.equal(pkg.exports, undefined);
  for (const m of page.matchAll(/import \{ ([^}]+) \} from 'koinos-tools/g)) {
    for (const name of m[1].split(',').map((n) => n.trim())) assert.ok(name in api, `${name} is not exported`);
  }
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

test('package.json runs the end-to-end test, and full-check runs that script', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.scripts['test:koilib-fixes'], 'node --test tools/koilib-fixes/e2e/koilib-fixes.e2e.js');
  assert.equal(pkg.dependencies.koilib, '10.0.0', 'the fixes are written for koilib 10.0.0 exactly');
  assert.ok(fullCheckRunsScript('test:koilib-fixes'), 'npm run full-check runs test:koilib-fixes');
});
