#!/usr/bin/env node
// The whole Koinos Tools site in one command, the same steps as .github/workflows/pages.yml (no node reads; the only
// network read is this repo's own confirmed scam reports on GitLab, which never stops the build):
// contract builds, site/lib, the book forwarding page, then the lists made from the repo's own chain memory.
// Output: site/ (Koinos Tools), tools/book-site/out/ (the book), tools/pocket-signer/out/ (Pocket Signer). Used on Carl's PC (site-jobs) and by anyone checking a clean copy.
//   npm ci && npm run build:pages
// Publish gate (audit AB-046 / AB-118 / AB-010, 2026-12-11): before anything is built, scripts/publish-gate.js checks
// with git (rev-parse, status --porcelain) that this is a clean copy of GitLab main, and the first step runs every
// test. Any failure stops the build, so a failing test, an edited file or another branch can never be uploaded.
// At the end it prints the commit and a fingerprint (SHA-256) of each folder to upload.
import { spawnSync } from 'node:child_process';
import { checkTree, buildHash } from './publish-gate.js';

export const STEPS = [
  'test', // the gate: every test, before anything is built
  'build:escrow-contract', 'build:gift-contract', 'build:claims-contract', 'build:token-contract', 'build:dao-contract',
  'build:token-lock-contract', 'build:htlc-contract', 'build:htlc-evm', 'build:multisig-contract', 'build:polls-contract',
  'build:book-sponsor-contract', 'build:book-flour-contract', 'build:egg-hunt-contract', 'build:mana-sponsor-contract',
  'build:site',
  // The book's and Pocket Signer's own sites, made BEFORE book:forward turns site/book into a forwarding page.
  'book:export', 'pocket-signer:export',
  'book:forward',
  ['ai-facts', '--memory', 'site/lib/chain-memory/mainnet'],
  ['token-list:same-names', '--memory', 'site/lib/chain-memory/mainnet', '--out', 'site/token-list/same-names.json'],
  ['new-on-koinos', '--memory', 'site/lib/chain-memory/mainnet'],
  ['scam-reports', '--gitlab', '--keep-on-fail'], // this repo's own GitLab issues, read only (AB-143); kept as is if unreadable
  ['search-previews', 'feeds'],
];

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
  console.log(`Publish gate: clean copy of GitLab main ${tree.commit}. Next: every test, then the build.`);
  for (const s of STEPS) run(s);
  console.log(`\nDone, from GitLab main ${tree.commit} (all tests passed). Upload these folders, and check the fingerprints:`);
  for (const [dir, project] of UPLOADS) console.log(`  ${dir}/  ->  ${project}   sha256 ${buildHash([dir])}`);
}
