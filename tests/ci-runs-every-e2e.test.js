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
let ci = read('.github/workflows/ci.yml');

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

// The jobs of ci.yml with their `run:` commands only (comments and other keys dropped), and whether anything in the job
// could let a failure pass (an if: on the job or a step, continue-on-error, "|| true", "; exit 0").
function jobs() {
  const out = [];
  const lines = ci.split('\n');
  let cur = null;
  let inJobs = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\S/.test(line)) { inJobs = /^jobs:/.test(line); cur = null; continue; }
    const head = line.match(/^  ([a-z0-9-]+):\s*$/);
    if (head && inJobs) { cur = { name: head[1], runs: [], soft: [] }; out.push(cur); continue; }
    if (!cur) continue;
    const code = line.replace(/\s+#.*$/, '');
    if (/^\s+(- )?if:/.test(code)) cur.soft.push(`if: (line ${i + 1})`);
    if (/continue-on-error:\s*true/.test(code)) cur.soft.push(`continue-on-error (line ${i + 1})`);
    const run = code.match(/^\s+(?:- )?run:\s*(.*)$/);
    if (run) {
      let cmd = run[1];
      if (cmd === '|' || cmd === '>') { // a block: the indented lines after it
        const ind = line.match(/^\s*/)[0].length;
        const block = [];
        while (i + 1 < lines.length && (lines[i + 1].trim() === '' || lines[i + 1].match(/^\s*/)[0].length > ind + 2)) block.push(lines[++i].replace(/\s+#.*$/, ''));
        cmd = block.join('\n');
      }
      if (/\|\|\s*true|;\s*exit 0|\|\|\s*exit 0/.test(cmd)) cur.soft.push(`a failure is ignored in: ${cmd.trim().slice(0, 80)}`);
      cur.runs.push(cmd);
    }
  }
  return out;
}

// the e2e files a script runs (only as arguments of a node command), following "npm run x" inside scripts
function scriptFiles(name, seen = new Set()) {
  const files = new Set();
  if (seen.has(name) || !scripts[name]) return files;
  seen.add(name);
  for (const part of scripts[name].split(/&&|\|\||;/).map((p) => p.trim())) {
    const npm = part.match(/^npm run ([\w:-]+)/);
    if (npm) for (const f of scriptFiles(npm[1], seen)) files.add(f);
    else if (/^node\b/.test(part)) for (const m of part.matchAll(/[\w./-]+\.e2e\.js/g)) files.add(m[0]);
  }
  return files;
}

function filesRunByCi() {
  const files = new Map(); // file -> job names
  const run = new Set();
  for (const job of jobs()) {
    for (const cmd of job.runs) {
      for (const part of cmd.split(/&&|\n/).map((p) => p.trim())) {
        const npm = part.match(/^npm run ([\w:-]+)/);
        const got = npm ? (run.add(npm[1]), scriptFiles(npm[1])) : /^node\b/.test(part) ? new Set([...part.matchAll(/[\w./-]+\.e2e\.js/g)].map((m) => m[0])) : new Set();
        for (const f of got) files.set(f, [...(files.get(f) ?? []), job]);
      }
    }
  }
  return { files, run };
}

test('AB-118: every end-to-end test file is run by a CI job', () => {
  const all = e2eFiles();
  assert.ok(all.length >= 50, 'the repo has its e2e tests');
  const { files } = filesRunByCi();
  const missing = all.filter((f) => !files.has(f));
  assert.deepEqual(missing, [], 'add these to an npm script a job in ci.yml runs');
});

test('AB-118: the escrow, EVM escrow, offer board, swap lock and EVM fuzz suites are in CI', () => {
  const { files, run } = filesRunByCi();
  for (const s of ['test:escrow', 'test:evm-fuzz', 'test:cross-chain-swap', 'test:chain']) assert.ok(run.has(s), `${s} runs in CI`);
  for (const f of ['tools/escrow/e2e/escrow.e2e.js', 'tools/escrow/e2e/evm-escrow.e2e.js', 'tools/escrow/e2e/evm-board.e2e.js',
    'tools/cross-chain-swap/e2e/swap.e2e.js', 'tools/cross-chain-swap/e2e/evm-fuzz.e2e.js', 'tools/local-chain/e2e/ignored-failure.e2e.js']) {
    assert.ok(files.has(f), `${f} runs in CI`);
  }
});

test('AB-118: no job that runs an end-to-end test can let a failure pass', () => {
  const { files } = filesRunByCi();
  const bad = new Set();
  for (const js of files.values()) for (const j of js) if (j.soft.length) bad.add(`${j.name}: ${j.soft.join('; ')}`);
  assert.deepEqual([...bad], []);
  assert.match(ci, /^on:\n  pull_request:/m);
});

test('AB-118: the guard itself can fail (a commented-out run, a skipped job, an ignored failure)', () => {
  const real = ci;
  const check = (text) => {
    const saved = ci;
    try { ci = text; const { files } = filesRunByCi(); return files.has('tools/escrow/e2e/escrow.e2e.js') && ![...files.get('tools/escrow/e2e/escrow.e2e.js')].some((j) => j.soft.length); } finally { ci = saved; }
  };
  assert.equal(check(real), true);
  // Works for a job of its own (`- run: ...`) and for a step in a shared job (`run: ...` under `- name:`).
  const line = /^(\s+)(- )?run: npm run test:escrow$/m;
  assert.match(real, line);
  assert.equal(check(real.replace(line, '$1$2run: echo skipped  # npm run test:escrow')), false);
  assert.equal(check(real.replace(line, '$1$2run: npm run test:escrow || true')), false);
  assert.equal(check(real.replace(line, '$1$2if: false\n$1  run: npm run test:escrow')), false);
});
