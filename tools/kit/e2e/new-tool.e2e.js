// The starter kit, end to end, on a full copy of this repo: plan and build one read-only tool and one app
// tool, then prove the promise: the whole `npm test` passes except the list of TODO(new-tool) spots,
// filling those spots makes it pass completely, and both new pages pass their own browser tests.
// Not part of "npm test". Run it with:  npm run test:kit  (needs Playwright's Chromium; Linux or macOS).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TODO_MARK } from '../scaffold/templates.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SKIP = new Set(['node_modules', '.git', 'test-results']);

function nodeTest(dir, files = []) {
  // A fresh test run, not a child of this one (node:test passes NODE_TEST_CONTEXT down otherwise).
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(process.execPath, ['--test', ...files], { cwd: dir, env, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const failed = [...r.stdout.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  return { code: r.status, failed, out: r.stdout + r.stderr };
}

function allFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (SKIP.has(name) || name === 'lib') continue;
    if (statSync(p).isDirectory()) allFiles(p, out);
    else out.push(p);
  }
  return out;
}

test('a new tool from the kit passes every guard test and its own browser test', { timeout: 20 * 60_000 }, async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'kit-e2e-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  // With .git: some guard tests list the repo's files or read a pinned commit with git.
  cpSync(ROOT, dir, { recursive: true, filter: (src) => { const top = relative(ROOT, src).split(/[\\/]/)[0]; return top === '.git' || !SKIP.has(top); } });
  symlinkSync(join(ROOT, 'node_modules'), join(dir, 'node_modules'), 'dir');
  const kit = (...argv) => execFileSync(process.execPath, ['tools/kit/scaffold/new-tool.js', ...argv], { cwd: dir, encoding: 'utf8' });

  kit('plan', 'try-viewer', '--name', 'Try viewer', '--icon', '🧪', '--tagline', 'A read-only page made by the kit test',
    '--category', 'wallet', '--summary', "Shows a wallet's Mana and the latest block, read only, to prove the starter kit works");
  kit('try-viewer');
  kit('plan', 'try-app', '--name', 'Try app', '--icon', '🧰', '--tagline', 'An app page made by the kit test',
    '--category', 'create', '--summary', 'A page where people act, with a check box before signing, to prove the starter kit works');
  kit('try-app', '--type', 'app');

  await t.test('npm test: only the list of spots to fill in fails', () => {
    const r = nodeTest(dir);
    assert.deepEqual(r.failed.filter((f) => !f.endsWith('tests/new-tool-todos.test.js')), [`no ${TODO_MARK} left from npm run new-tool`], r.out.slice(-4000));
  });

  await t.test('filled in, npm test passes completely', () => {
    for (const file of allFiles(dir)) {
      if (file.includes(`${sep}tools${sep}kit${sep}`) || file.endsWith('CLAUDE.md') || file.endsWith('new-tool-todos.test.js')) continue;
      const text = readFileSync(file, 'utf8');
      if (text.includes(TODO_MARK)) writeFileSync(file, text.replaceAll(TODO_MARK, 'Filled in'));
    }
    const r = nodeTest(dir);
    assert.equal(r.code, 0, r.failed.join('\n') + r.out.slice(-4000));
  });

  await t.test('both new pages pass their own browser tests', () => {
    for (const id of ['try-viewer', 'try-app']) {
      const r = nodeTest(dir, [`tools/${id}/e2e/${id}.e2e.js`]);
      assert.equal(r.code, 0, `${id}: ${r.out.slice(-4000)}`);
    }
  });
});
