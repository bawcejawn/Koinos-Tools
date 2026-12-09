#!/usr/bin/env node
// CI helper: install Playwright's Chromium with its system packages, retrying when the runner's
// package mirror is having a bad moment (seen 2026-12-09: "Unable to locate package fonts-unifont",
// "packages.microsoft.com ... 403 Forbidden"). Before each retry on Linux it re-enables Ubuntu's
// universe component and refreshes the package lists. Usage: node scripts/install-browser.js

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export const INSTALL = ['npx', ['playwright', 'install', '--with-deps', 'chromium']];
export const REFRESH = [
  ['sudo', ['add-apt-repository', '-y', 'universe']],
  ['sudo', ['apt-get', 'update']],
];

/**
 * Runs the install up to `tries` times. run(cmd, args) returns an exit code; wait(ms) pauses.
 * Returns the number of the try that worked; throws after the last failure.
 */
export async function installBrowser({ run, wait, platform = process.platform, tries = 3, log = console.log } = {}) {
  for (let n = 1; n <= tries; n += 1) {
    if (run(...INSTALL) === 0) return n;
    if (n === tries) break;
    log(`Browser install failed (try ${n} of ${tries}). Refreshing package lists and trying again.`);
    await wait(15_000 * n);
    if (platform === 'linux') for (const step of REFRESH) run(...step); // a failed refresh is fine: the next try says
  }
  throw new Error(`Browser install failed ${tries} times`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32' }).status ?? 1;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  installBrowser({ run, wait }).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
