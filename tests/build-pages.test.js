// npm run build:pages runs the same build steps as the Pages workflow, so a site built by hand matches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { STEPS } from '../scripts/build-pages.js';

test('build:pages runs every npm step of the Pages build, in the same order, and nothing that reads a node', () => {
  const yml = readFileSync(new URL('../.github/workflows/pages.yml', import.meta.url), 'utf8');
  const build = yml.slice(yml.indexOf('\n  build:'));
  const inYml = [...build.matchAll(/npm run ([\w:-]+)/g)].map((m) => m[1]).filter((n) => n !== 'scam-reports');
  const names = STEPS.map((s) => (Array.isArray(s) ? s[0] : s));
  assert.equal(names[0], 'test', 'the publish gate: every test runs before anything is built (AB-046)');
  names.shift();
  const own = ['book:export', 'pocket-signer:export']; // the two other sites, not part of the Koinos Tools Pages build
  assert.deepEqual(names.filter((n) => !own.includes(n)), inYml);
  // The book must be exported before book:forward replaces site/book with a forwarding page.
  for (const n of own) assert.ok(names.indexOf(n) < names.indexOf('book:forward'), n);
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.equal(pkg.scripts['build:pages'], 'node scripts/build-pages.js');
  for (const n of names) assert.ok(pkg.scripts[n], n);
  assert.ok(pkg.scripts.test);
});
