#!/usr/bin/env node
// The whole Koinos Tools site in one command, the steps in scripts/publish-steps.json (no node reads; the only
// network read is this repo's own confirmed scam reports on GitLab, which never stops the build):
// contract builds, every test, site/lib, the book forwarding page, then the lists made from the repo's own chain memory.
// Output: site/ (Koinos Tools), tools/book-site/out/ (the book), tools/pocket-signer/out/ (Pocket Signer). Used on Carl's PC (site-jobs) and by anyone checking a clean copy.
//   npm ci && npm run build:pages
// Publish gate (audit AB-046 / AB-118 / AB-010, 2026-12-11): before anything is built, scripts/publish-gate.js checks
// with git (rev-parse, status --porcelain) that this is a clean copy of GitLab main; after the contract builds, every
// test runs. Any failure stops the build, so a failing test, an edited file or another branch can never be uploaded.
// At the end it prints the commit and a fingerprint (SHA-256) of each folder to upload.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkTree, buildHash } from './publish-gate.js';

// The steps live in scripts/publish-steps.json (audit AB-144), the one list this script and Carl's PC runner both read:
// every contract build first (they publish nothing, and no test then skips for a missing build), then the gate (every
// test), then the sites. Nothing is built for upload unless every test passed.
export const PUBLISH_STEPS = JSON.parse(readFileSync(new URL('./publish-steps.json', import.meta.url), 'utf8'));
export const STEPS = [...PUBLISH_STEPS.builds, 'test', ...PUBLISH_STEPS.site];

function run(step) {
  const [name, ...args] = Array.isArray(step) ? step : [step];
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  console.log(`\n== npm run ${name}${args.length ? ` -- ${args.join(' ')}` : ''} ==`);
  const r = spawnSync(npm, ['run', name, ...(args.length ? ['--', ...args] : [])], { stdio: 'inherit', shell: process.platform === 'win32' });
  if (r.status !== 0) {
    console.error(`\nStopped: npm run ${name} failed. Nothing to upload yet.`);
    process.exit(r.status ?? 1);
  }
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
  console.log(`Publish gate: clean copy of GitLab main ${tree.commit}. Next: the contract builds, every test, then the sites.`);
  for (const s of STEPS) run(s);
  console.log(`\nDone, from GitLab main ${tree.commit} (all tests passed). Upload these folders, and check the fingerprints:`);
  for (const [dir, project] of UPLOADS) console.log(`  ${dir}/  ->  ${project}   sha256 ${buildHash([dir])}`);
}
