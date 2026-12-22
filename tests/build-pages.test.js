// npm run build:pages and Carl's PC runner publish from ONE list, scripts/publish-steps.json (audit AB-144): every
// contract build, then every test, then the sites. GitHub Actions is gone, so .github/workflows/pages.yml is no
// longer the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PUBLISH_STEPS, STEPS, buildFolders } from '../scripts/build-pages.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const names = STEPS.map((s) => (Array.isArray(s) ? s[0] : s));

test('build:pages runs the repo\'s own list: every contract build, then every test, then the sites', () => {
  assert.equal(pkg.scripts['build:pages'], 'node scripts/build-pages.js');
  for (const n of names) assert.ok(pkg.scripts[n], n);
  const t = names.indexOf('test');
  assert.ok(t > 0, 'the publish gate: every test runs (AB-046)');
  assert.deepEqual(names.slice(0, t), PUBLISH_STEPS.builds, 'only contract builds come before the tests');
  for (const b of PUBLISH_STEPS.builds) assert.match(b, /^build:[\w-]+-(contract|evm)$/, b);
  // every contract build the repo has, so no test skips on the runner for a missing build
  const all = Object.keys(pkg.scripts).filter((k) => /^build:[\w-]+-contract$|^build:htlc-evm$/.test(k)).sort();
  assert.deepEqual([...PUBLISH_STEPS.builds].sort(), all);
  // anything that makes something to upload comes after the tests
  for (const n of ['build:site', 'book:export', 'pocket-signer:export', 'book:forward']) assert.ok(names.indexOf(n) > t, n);
  // The book must be exported before book:forward replaces site/book with a forwarding page.
  for (const n of ['book:export', 'pocket-signer:export']) assert.ok(names.indexOf(n) < names.indexOf('book:forward'), n);
});

test('no publish step reads a Koinos node (only scam-reports reads this repo\'s own GitHub issues, and keeps going if it can\'t)', () => {
  const nodeReaders = ['health-board', 'mana-costs', 'pool-depth', 'chain-memory:refresh', 'token-grades', 'this-week', 'egg-hunt:eggs'];
  for (const n of nodeReaders) assert.ok(!names.includes(n), n);
  const scam = STEPS.find((s) => Array.isArray(s) && s[0] === 'scam-reports');
  assert.deepEqual(scam, ['scam-reports', '--github', '--keep-on-fail']);
});

test('contract builds run side by side, so each one is known by the folders it writes to, also through other builds', () => {
  for (const b of PUBLISH_STEPS.builds) assert.ok(buildFolders(pkg.scripts, b).size > 0, `${b} names its folder with --prefix`);
  const sponsor = buildFolders(pkg.scripts, 'build:book-sponsor-contract');
  for (const f of buildFolders(pkg.scripts, 'build:book-rewards-contract')) assert.ok(sponsor.has(f), `the sponsor build also builds ${f}`);
});
