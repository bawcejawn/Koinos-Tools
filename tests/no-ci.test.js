// NO GitHub Actions, no GitLab CI (Carl, 2026-12-12: "NO ACTIONS! all the testing gets done here first. I dont want any
// risk of suspension or exile"). GitHub suspended Carl's account on 2026-12-10 over Actions use; the repo came back to
// GitHub with no workflow at all. Tests run in Claude's cloud workspace (npm test, npm run full-check) before a pull
// request merges, and on Carl's PC runner before anything is published (scripts/test-plan.js says where).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { CI_FILES, ciFilesPresent } from '../scripts/test-plan.js';

const root = new URL('../', import.meta.url);

test('this repo has no CI file: no GitHub workflow, no Dependabot, no GitLab CI', () => {
  assert.deepEqual(ciFilesPresent(), [], 'delete these: nothing may run on GitHub or GitLab for this repo');
  assert.ok(CI_FILES.includes('.github/workflows'));
});

test('no workflow file hides anywhere else in the repo (a .yml with jobs: and runs-on:)', () => {
  const found = [];
  const walk = (dir) => {
    for (const e of readdirSync(new URL(`${dir}/`, root), { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const p = dir === '.' ? e.name : `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!/(^|\/)(node_modules|\.git|lib|out|test-results|local-chain-data)$/.test(p)) walk(p); continue; }
      if (!/\.ya?ml$/.test(e.name)) continue;
      const text = readFileSync(new URL(p, root), 'utf8');
      if (/^jobs:/m.test(text) && /runs-on:/.test(text)) found.push(p);
    }
  };
  walk('.');
  // The event alert recipes are workflows for OTHER people's repos, shown as text on a page (paused); none is in a
  // folder GitHub runs.
  assert.deepEqual(found.filter((p) => p.startsWith('.github/') || p.startsWith('.gitlab')), []);
});

// The event alert recipe Action (tools/*/action.yml) is for other people's repos: keep it pinned to full commit ids.
const actions = readdirSync(new URL('tools/', root))
  .map((t) => `tools/${t}/action.yml`)
  .filter((p) => existsSync(new URL(p, root)))
  .map((p) => [p, readFileSync(new URL(p, root), 'utf8')]);
for (const [file, yml] of actions) {
  test(`${file}: every action it uses is pinned to a full commit id`, () => {
    for (const m of yml.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)) {
      const ref = m[1];
      if (ref.startsWith('./')) continue;
      assert.match(ref, /^[A-Za-z0-9-]+\/[A-Za-z0-9._/-]+@[0-9a-f]{40}$/, `${file}: ${ref} is not pinned to a commit id`);
    }
  });
}
