// The developer pages' code examples: a new developer copies the install line, then the code, and it runs.
// Every import names a real file and real exports, in this repo and at the commit the install line names.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, SHOWN_IN, readPin } from '../scripts/installer-pin.js';

const PAGES = ['koilib-fixes', 'abi-registry', 'contract-finder', 'known-contracts', 'contract-diff', 'fast-tx-research', 'event-decoder',
  'mana-budget', 'game-kit', 'fair-game-helpers', 'predeploy-check'];
const pin = readPin();
const git = (...args) => spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 26 });
const isRepo = git('rev-parse', '--is-inside-work-tree').stdout.trim() === 'true';
const text = (html) => html.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&amp;', '&');
const page = (id) => readFileSync(join(ROOT, 'site', id, 'index.html'), 'utf8');
const imports = (html) => [...html.matchAll(/<pre id="[^"]+">([\s\S]*?)<\/pre>/g)].flatMap((m) =>
  [...text(m[1]).matchAll(/import \{([^}]+)\} from '([^']*tools\/[^']+)'/g)].map((i) => ({ names: i[1].split(',').map((n) => n.trim().split(' ')[0]).filter(Boolean), from: i[2] })));

test('every example says how to install it, at the pinned commit, and re-pinning updates the line', () => {
  for (const id of PAGES) {
    assert.ok(page(id).includes(`npm install github:bawcejawn/Koinos-Tools#${pin.commit}</pre>`), id);
    assert.ok(SHOWN_IN.includes(`site/${id}/index.html`), `${id} in SHOWN_IN (scripts/installer-pin.js)`);
  }
});

test('every import in an example works after that install', async () => {
  for (const id of PAGES) {
    const list = imports(page(id));
    assert.ok(list.length > 0, `${id} has an import`);
    for (const { names, from } of list) {
      assert.match(from, /^koinos-tools\/tools\//, `${id}: ${from} (a path like ./tools/ works only inside this repo)`);
      const path = from.slice('koinos-tools/'.length);
      assert.ok(existsSync(join(ROOT, path)), `${id}: ${path}`);
      const module = await import(pathToFileURL(join(ROOT, path)).href);
      for (const n of names) assert.ok(n in module, `${id}: ${path} exports ${n}`);
      if (!isRepo) continue;
      const then = git('show', `${pin.commit}:${path}`);
      assert.equal(then.status, 0, `${id}: ${path} is in the pinned commit`);
      for (const n of names) assert.match(then.stdout, new RegExp(`export[^;]*\\b${n}\\b`), `${id}: ${path} exports ${n} at the pinned commit`);
    }
  }
});

test('developer pages do not claim checks that no longer run by themselves (no CI since 2026-12-12)', () => {
  for (const id of [...PAGES, 'source-verification', 'chain-memory', 'local-chain', 'starter-app', 'code-cookbook', 'connect-button-kit', 'sign-preview']) {
    assert.doesNotMatch(text(page(id)), /GitHub (workflow|Action)s?\b|\bour CI\b|\bCI (checks|runs|rebuilds)|every hour|every week|every Monday/i, id);
  }
});
