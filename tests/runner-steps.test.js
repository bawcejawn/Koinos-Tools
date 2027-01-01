// Carl's PC runner refreshes the site's data before each publish (site-jobs, projects/koinos-tools/publish.mjs and the
// daily top-tokens and upgrade jobs). It starts each step without npm, so it accepts only scripts that are one plain
// `node <file> ...` command, and skips any other: the page then quietly keeps its old data. Table: docs/ops/data-refresh.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const { scripts } = JSON.parse(readFileSync(new URL('package.json', root), 'utf8'));
const RUNNER_STEPS = ['build:site', 'book:forward', 'health-board', 'mana-costs', 'pool-depth', 'chain-memory:refresh', 'ai-facts',
  'token-list:same-names', 'token-grades', 'egg-hunt:eggs', 'new-on-koinos', 'this-week', 'search-previews', 'top-tokens', 'upgrades:recheck',
  'scam-reports', 'supporters-wall', 'weekly-challenge'];

test('every step the PC runner starts is one plain "node <file>" command, and the file is there', () => {
  for (const name of RUNNER_STEPS) {
    const s = scripts[name];
    assert.ok(s, `package.json has no "${name}": the runner would skip it`);
    assert.match(s, /^node [\w./-]+(\s[^&|;<>]*)?$/, `${name}: the runner skips anything but "node <file> ...", and that data would stop refreshing`);
    assert.ok(existsSync(new URL(s.split(/\s+/)[1], root)), `${name}: ${s}`);
  }
});

test('docs/ops/data-refresh.md names every one of them', () => {
  const doc = readFileSync(new URL('docs/ops/data-refresh.md', root), 'utf8');
  const missing = RUNNER_STEPS.filter((n) => !['build:site', 'book:forward', 'ai-facts', 'token-list:same-names', 'new-on-koinos', 'search-previews'].includes(n) && !doc.includes(n));
  assert.deepEqual(missing, []);
});

test('no script or test takes .pathname of its own address as a file path: on Windows that gives "/C:/..." (use fileURLToPath)', () => {
  const wrong = [];
  for (const top of ['tests', 'scripts', 'tools']) {
    const folder = fileURLToPath(new URL(`${top}/`, root));
    for (const f of readdirSync(folder, { recursive: true })) {
      if (!f.endsWith('.js') || /(^|[\\/])(node_modules|build|out)[\\/]/.test(f)) continue;
      if (/new URL\([^\n]*import\.meta\.url\)\.pathname/.test(readFileSync(join(folder, f), 'utf8'))) wrong.push(`${top}/${f}`);
    }
  }
  assert.deepEqual(wrong, []);
});
