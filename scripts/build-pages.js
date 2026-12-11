#!/usr/bin/env node
// The whole Koinos Tools site in one command, the same steps as .github/workflows/pages.yml (no network, no node reads):
// contract builds, site/lib, the book forwarding page, then the lists made from the repo's own chain memory.
// Output: site/ (Koinos Tools), tools/book-site/out/ (the book), tools/pocket-signer/out/ (Pocket Signer). Used on Carl's PC (site-jobs) and by anyone checking a clean copy.
//   npm ci && npm run build:pages
import { spawnSync } from 'node:child_process';

export const STEPS = [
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

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith('build-pages.js')) {
  for (const s of STEPS) run(s);
  console.log('\nDone. Upload: site/ (koinos-tools), tools/book-site/out/ (sams-koinos-book), tools/pocket-signer/out/ (pocket-signer).');
}
