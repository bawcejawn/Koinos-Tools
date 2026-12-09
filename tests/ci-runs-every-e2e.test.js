// Audit AB-118 (2026-12-09): a test that CI never runs protects nothing. Every end-to-end test file in the repo
// (tools/*/e2e/*.e2e.js, tests on a real chain) must be run by a job in .github/workflows/ci.yml, directly or through
// the npm scripts that job runs. The escrow (escrow.e2e.js), the EVM escrow and offer board (evm-escrow.e2e.js,
// evm-board.e2e.js), the swap lock contracts (swap.e2e.js) and the EVM fuzz hold the attack tests of AB-101..AB-112.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');
const scripts = JSON.parse(read('package.json')).scripts;
const ci = read('.github/workflows/ci.yml');

function e2eFiles(dir = 'tools') {
  const out = [];
  for (const e of readdirSync(new URL(`${dir}/`, root), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name.startsWith('.')) continue;
    const p = `${dir}/${e.name}`;
    if (e.isDirectory()) out.push(...e2eFiles(p));
    else if (e.name.endsWith('.e2e.js')) out.push(p);
  }
  return out;
}

// every file named by the npm scripts a CI job runs, following "npm run x" inside scripts
function filesRunByCi() {
  const seen = new Set();
  const files = new Set();
  const walk = (name) => {
    if (seen.has(name) || !scripts[name]) return;
    seen.add(name);
    for (const m of scripts[name].matchAll(/npm run ([\w:-]+)/g)) walk(m[1]);
    for (const m of scripts[name].matchAll(/[\w./-]+\.e2e\.js/g)) files.add(m[0]);
  };
  for (const m of ci.matchAll(/npm run ([\w:-]+)/g)) walk(m[1]);
  for (const m of ci.matchAll(/[\w./-]+\.e2e\.js/g)) files.add(m[0]);
  return { files, scripts: seen };
}

test('AB-118: every end-to-end test file is run by a CI job', () => {
  const all = e2eFiles();
  assert.ok(all.length >= 50, 'the repo has its e2e tests');
  const { files } = filesRunByCi();
  const missing = all.filter((f) => !files.has(f));
  assert.deepEqual(missing, [], 'add these to an npm script a job in ci.yml runs');
});

test('AB-118: the escrow, EVM escrow, offer board, swap lock and EVM fuzz suites are in CI', () => {
  const { files, scripts: run } = filesRunByCi();
  for (const s of ['test:escrow', 'test:evm-fuzz', 'test:cross-chain-swap', 'test:chain']) assert.ok(run.has(s), `${s} runs in CI`);
  for (const f of ['tools/escrow/e2e/escrow.e2e.js', 'tools/escrow/e2e/evm-escrow.e2e.js', 'tools/escrow/e2e/evm-board.e2e.js',
    'tools/cross-chain-swap/e2e/swap.e2e.js', 'tools/cross-chain-swap/e2e/evm-fuzz.e2e.js', 'tools/local-chain/e2e/ignored-failure.e2e.js']) {
    assert.ok(files.has(f), `${f} runs in CI`);
  }
});

test('AB-118: a CI job that runs a chain suite is not skipped on pull requests', () => {
  const starts = [...ci.matchAll(/\n  ([a-z0-9-]+):\n/g)].map((m) => m.index);
  for (const s of ['test:escrow', 'test:evm-fuzz', 'test:cross-chain-swap']) {
    const at = ci.indexOf(`npm run ${s}`);
    const from = starts.filter((i) => i < at).at(-1);
    const job = ci.slice(from, at);
    assert.doesNotMatch(job, /\n    if:/, `${s}: its job has no if: condition`);
    assert.doesNotMatch(job, /continue-on-error: true/, `${s}: a failure fails CI`);
  }
  assert.match(ci, /^on:\n  pull_request:/m);
});
