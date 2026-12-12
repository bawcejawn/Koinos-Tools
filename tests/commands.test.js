// CLAUDE.md lists every npm command, so a tool built later cannot be left out. Every end-to-end test (test:*) runs in
// npm run full-check (tests/ci-runs-every-e2e.test.js). Every e2e file is run by some npm script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const scripts = JSON.parse(read('package.json')).scripts;
const claude = read('CLAUDE.md');

test('CLAUDE.md lists every npm command', () => {
  for (const name of Object.keys(scripts)) {
    if (name === 'test') continue; // "npm test"
    assert.match(claude, new RegExp(`npm run ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`), `CLAUDE.md has no "npm run ${name}"`);
  }
});

test('every e2e file is run by an npm script', () => {
  const all = Object.values(scripts).join('\n');
  const dirs = readdirSync(new URL('tools/', root)).map((t) => `tools/${t}/e2e`).concat('tests/e2e');
  for (const dir of dirs.filter((d) => existsSync(new URL(d, root)))) {
    for (const f of readdirSync(new URL(`${dir}/`, root)).filter((x) => x.endsWith('.e2e.js'))) {
      assert.ok(all.includes(`${dir}/${f}`), `${dir}/${f} is not run by any npm script`);
    }
  }
});
