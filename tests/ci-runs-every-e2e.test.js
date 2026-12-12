// Audit AB-118 (2026-12-09): a test that never runs protects nothing. GitHub Actions are gone (2026-12-12), so the
// place every end-to-end test runs is `npm run full-check` (scripts/full-check.js): `npm test`, then EVERY `test:*`
// npm script. Claude runs it in the cloud workspace before merging chain or page changes. So every e2e file
// (tools/*/e2e/*.e2e.js) must be run by a `test:*` script, directly or through the npm scripts it runs, and no such
// script may let a failure pass. The escrow (escrow.e2e.js), EVM escrow and offer board (evm-escrow.e2e.js,
// evm-board.e2e.js), swap lock contracts (swap.e2e.js) and EVM fuzz hold the attack tests of AB-101..AB-112.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fullCheckRuns } from '../scripts/test-plan.js';

const root = new URL('../', import.meta.url);
const scripts = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')).scripts;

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

const SOFT = /\|\|\s*true|;\s*exit 0|\|\|\s*exit 0|--test-skip-pattern|\|\|\s*echo/;

// the e2e files a script runs (as arguments of a node command), following "npm run x"; soft = parts that hide a failure
function scriptFiles(table, name, seen = new Set(), soft = []) {
  const files = new Set();
  if (seen.has(name) || !table[name]) return files;
  seen.add(name);
  if (SOFT.test(table[name])) soft.push(`${name}: ${table[name].slice(0, 80)}`);
  for (const part of table[name].split(/&&|\|\||;/).map((p) => p.trim())) {
    const npm = part.match(/^npm run ([\w:-]+)/);
    if (npm) for (const f of scriptFiles(table, npm[1], seen, soft)) files.add(f);
    else if (/^node\b/.test(part)) for (const m of part.matchAll(/[\w./-]+\.e2e\.js/g)) files.add(m[0]);
  }
  return files;
}

function filesRunByFullCheck(table = scripts) {
  const files = new Map(); // file -> scripts
  const soft = [];
  for (const s of fullCheckRuns()) {
    if (s === 'test') continue;
    for (const f of scriptFiles(table, s, new Set(), soft)) files.set(f, [...(files.get(f) ?? []), s]);
  }
  return { files, soft };
}

test('AB-118: every end-to-end test file is run by a test:* script, so npm run full-check runs it', () => {
  const all = e2eFiles();
  assert.ok(all.length >= 50, 'the repo has its e2e tests');
  const { files } = filesRunByFullCheck();
  assert.deepEqual(all.filter((f) => !files.has(f)), [], 'add these to a test:* npm script');
});

test('AB-118: full-check runs npm test first, then every test:* script', () => {
  const runs = fullCheckRuns();
  assert.equal(runs[0], 'test');
  assert.deepEqual([...runs].slice(1).sort(), Object.keys(scripts).filter((n) => n.startsWith('test:')).sort());
});

test('AB-118: the escrow, EVM escrow, offer board, swap lock and EVM fuzz suites run in full-check', () => {
  const { files } = filesRunByFullCheck();
  const runs = fullCheckRuns();
  for (const s of ['test:escrow', 'test:evm-fuzz', 'test:cross-chain-swap', 'test:chain']) assert.ok(runs.includes(s), `${s} runs`);
  for (const f of ['tools/escrow/e2e/escrow.e2e.js', 'tools/escrow/e2e/evm-escrow.e2e.js', 'tools/escrow/e2e/evm-board.e2e.js',
    'tools/cross-chain-swap/e2e/swap.e2e.js', 'tools/cross-chain-swap/e2e/evm-fuzz.e2e.js', 'tools/local-chain/e2e/ignored-failure.e2e.js']) {
    assert.ok(files.has(f), `${f} runs`);
  }
});

test('AB-118: no test:* script can let a failure pass', () => {
  assert.deepEqual(filesRunByFullCheck().soft, []);
});

test('AB-118: the guard itself can fail (a dropped file, an ignored failure)', () => {
  const real = scripts['test:escrow'];
  assert.match(real, /escrow\.e2e\.js/);
  const soft = [];
  const dropped = scriptFiles({ 'test:escrow': 'node --test tools/other.e2e.js' }, 'test:escrow', new Set(), soft);
  assert.equal(dropped.has('tools/escrow/e2e/escrow.e2e.js'), false);
  scriptFiles({ 'test:escrow': `${real} || true` }, 'test:escrow', new Set(), soft);
  assert.equal(soft.length, 1);
});
