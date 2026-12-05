// CLAUDE.md lists every npm command, and every end-to-end test (test:*) has its own CI job, so a
// tool built later cannot be left out of either. Every e2e file is run by some npm script.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const scripts = JSON.parse(read('package.json')).scripts;
const claude = read('CLAUDE.md');
const ci = read('.github/workflows/ci.yml');

test('CLAUDE.md lists every npm command', () => {
  for (const name of Object.keys(scripts)) {
    if (name === 'test') continue; // "npm test"
    assert.match(claude, new RegExp(`npm run ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(\\s|$)`), `CLAUDE.md has no "npm run ${name}"`);
  }
});

test('every test:* script runs in CI', () => {
  for (const name of Object.keys(scripts).filter((n) => n.startsWith('test:'))) {
    assert.match(ci, new RegExp(`run: npm run ${name}\\n`), `no CI job runs "npm run ${name}"`);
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
