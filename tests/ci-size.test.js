// Lighter CI (2026-12-10). About 100 jobs on every push to a pull request was too much load on GitHub.
// Carl: "much lighter test setups without compromising security". So the e2e tests now share a few jobs
// (pages-N, chain-N), and pull requests test one Node version instead of three. Nothing is dropped:
// ci-runs-every-e2e.test.js still checks that every e2e file runs and that no failure can pass.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const jobs = [...ci.matchAll(/^ {2}([a-z0-9-]+):\n/gm)].map((m) => m[1]);

test('CI stays small: a few shared end-to-end jobs, not one job per test', () => {
  assert.ok(jobs.length <= 30, `ci.yml has ${jobs.length} jobs; add new tests as steps of a pages-N or chain-N job`);
  assert.ok(jobs.filter((j) => /^(pages|chain)-\d+$/.test(j)).length >= 4);
});

test('every pull request still runs the full npm test (secret scan, guards, security) on Linux and Windows', () => {
  assert.match(ci, /^on:\n {2}pull_request:\n {2}push:\n {4}branches: \[main\]/m);
  assert.match(ci, /os: \[ubuntu-latest, windows-latest\]/);
  assert.match(ci, /node: \$\{\{ github\.event_name == 'pull_request' && fromJSON\('\[22\]'\) \|\| fromJSON\('\[22, 24, 26\]'\) \}\}/);
  assert.match(ci, /\n {6}- run: npm test\n/);
  // npm test runs every *.test.js, the secret scan (tests/secrets.test.js) among them.
  assert.equal(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).scripts.test, 'node --test');
});

test('a new pull request push cancels the run it replaces', () => {
  assert.match(ci, /concurrency:\n {2}group: ci-\$\{\{ github\.ref \}\}\n {2}cancel-in-progress: true/);
});
