#!/usr/bin/env node
// The whole Koinos Tools site in one command, the steps in scripts/publish-steps.json (no node reads; the only
// network read is this repo's own confirmed scam reports on GitHub, which never stops the build):
// contract builds, every test, site/lib, the book forwarding page, then the lists made from the repo's own chain memory.
// Output: site/ (Koinos Tools), tools/book-site/out/ (the book), tools/pocket-signer/out/ (Pocket Signer). Used on Carl's PC (site-jobs) and by anyone checking a clean copy.
//   npm ci && npm run build:pages
// Publish gate (audit AB-046 / AB-118 / AB-010, 2026-12-11): before anything is built, scripts/publish-gate.js checks
// with git (rev-parse, status --porcelain) that this is a clean copy of main; after the contract builds, every
// test runs. Any failure stops the build, so a failing test, an edited file or another branch can never be uploaded.
// At the end it prints the commit and a fingerprint (SHA-256) of each folder to upload.
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { runInLanes } from './lanes.js';
import { explainFailures } from './failures.js';
import { checkTree, buildHash } from './publish-gate.js';

// The steps live in scripts/publish-steps.json (audit AB-144), the one list this script and Carl's PC runner both read:
// every contract build first (they publish nothing, and no test then skips for a missing build), then the gate (every
// test), then the sites. Nothing is built for upload unless every test passed.
export const PUBLISH_STEPS = JSON.parse(readFileSync(new URL('./publish-steps.json', import.meta.url), 'utf8'));
export const STEPS = [...PUBLISH_STEPS.builds, 'test', ...PUBLISH_STEPS.site];

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const seconds = (since) => `${((Date.now() - since) / 1000).toFixed(0)} s`;

function stop(name, lines = []) {
  console.error(`\nStopped: npm run ${name} failed. Nothing to upload yet.`);
  if (lines.length) console.error(lines.join('\n'));
  process.exit(1);
}

function run(step) {
  const [name, ...args] = Array.isArray(step) ? step : [step];
  console.log(`\n== npm run ${name}${args.length ? ` -- ${args.join(' ')}` : ''} ==`);
  const r = spawnSync(npm, ['run', name, ...(args.length ? ['--', ...args] : [])], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) stop(name);
}

/** The folders a contract build writes to, following the npm scripts it runs: two builds of one folder can't overlap. */
export function buildFolders(scripts, name, seen = new Set()) {
  if (seen.has(name) || !scripts[name]) return new Set();
  seen.add(name);
  const own = [...scripts[name].matchAll(/--prefix (\S+)/g)].map((m) => m[1]);
  return new Set([...own, ...[...scripts[name].matchAll(/npm run (build:[\w-]+)/g)].flatMap((m) => [...buildFolders(scripts, m[1], seen)])]);
}

/** The contract builds, four at a time: each is mostly npm ci unpacking the compiler. Shows a build's output only if it fails. */
async function buildContracts(names) {
  const { scripts } = JSON.parse(readFileSync('package.json', 'utf8'));
  console.log(`\n== ${names.length} contract builds, four at a time ==`);
  await runInLanes(names, [1, 2, 3, 4], (n) => buildFolders(scripts, n), (name) => new Promise((resolve) => {
    const t0 = Date.now();
    let out = '';
    const child = spawn(npm, ['run', name], { stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('error', (e) => stop(name, [e.message]));
    child.on('close', (code) => {
      if (code !== 0) stop(name, [out]);
      console.log(`${name}: built (${seconds(t0)})`);
      resolve();
    });
  }));
}

/** Every test: a dot for each one that passes, and at the end which failed, where and why. */
function runTests() {
  const t0 = Date.now();
  const report = 'test-results/publish-tests.tap'; // git-ignored
  mkdirSync('test-results', { recursive: true });
  console.log('\n== npm test (every test) ==');
  const r = spawnSync(npm, ['test', '--', '--test-reporter=dot', '--test-reporter-destination=stdout', '--test-reporter=tap', `--test-reporter-destination=${report}`], { stdio: 'inherit', shell: process.platform === 'win32' });
  let text = '';
  try { text = readFileSync(report, 'utf8'); } catch { /* the tests never started: npm said why above */ }
  if (r.status !== 0) stop('test', [...explainFailures(text, { root: process.cwd() }), `  Everything it printed: ${report}`]);
  console.log(`\nEvery test passed (${text.match(/^# pass (\d+)/m)?.[1] ?? '?'} in ${seconds(t0)}).`);
}

export const UPLOADS = Object.freeze([
  ['site', 'koinos-tools'], ['tools/book-site/out', 'sams-koinos-book'], ['tools/pocket-signer/out', 'pocket-signer'],
]);

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('build-pages.js')) {
  const tree = checkTree();
  if (!tree.ok) {
    console.error('\nStopped by the publish gate. Nothing was built and nothing should be uploaded:');
    for (const p of tree.problems) console.error(`  - ${p}`);
    process.exit(1);
  }
  console.log(`Publish gate: clean copy of main ${tree.commit}. Next: the contract builds, every test, then the sites.`);
  await buildContracts(PUBLISH_STEPS.builds);
  runTests();
  for (const s of PUBLISH_STEPS.site) run(s);
  console.log(`\nDone, from main ${tree.commit} (all tests passed). Upload these folders, and check the fingerprints:`);
  for (const [dir, project] of UPLOADS) console.log(`  ${dir}/  ->  ${project}   sha256 ${buildHash([dir])}`);
}
