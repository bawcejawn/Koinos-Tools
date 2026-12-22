// Builds the boss raid end-to-end test's TEST ONLY contracts with the boss raid's own pinned compiler, under
// contract/build/test-contracts (git-ignored). Never deployed anywhere but a local test chain.
//  - short-day: the real raid source with one change, a "day" of 4 seconds instead of 24 hours, so the test can
//    hit again on the next "day". Its fingerprint differs, so the reader never accepts it.
//  - the escrow's attack contracts (relay), to prove a contract can't act for a player.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
export const SHORT_DAY_MS = 4000;

function build(name, srcDir, change) {
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(srcDir, join(dir, 'assembly'), { recursive: true });
  if (change) change(dir);
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}

export function buildShortDayRaid() {
  return build('short-day', join(CONTRACT, 'assembly'), (dir) => {
    const file = join(dir, 'assembly', 'BossRaid.ts');
    const src = readFileSync(file, 'utf8');
    const line = 'const DAY_MS: u64 = 86400000;';
    if (!src.includes(line)) throw new Error('BossRaid.ts no longer has the DAY_MS line the test build changes');
    writeFileSync(file, src.replace(line, `const DAY_MS: u64 = ${SHORT_DAY_MS}; // TEST ONLY short day`));
  });
}

const ATTACKS = fileURLToPath(new URL('../../escrow/e2e/contracts/', import.meta.url));
export const buildAttackContract = (name) => build(name, join(ATTACKS, name, 'assembly'));

// The helper that tries to throw away bad rolls (contracts/dodger).
export const buildDodger = () => build('dodger', fileURLToPath(new URL('./contracts/dodger/assembly/', import.meta.url)));
