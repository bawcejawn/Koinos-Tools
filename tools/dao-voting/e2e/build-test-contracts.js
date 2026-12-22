// Builds the DAO voting end-to-end test's TEST ONLY contracts with the DAO's own pinned compiler, under
// contract/build/test-contracts (git-ignored). Never deployed anywhere but a local test chain.
//  - fast-dao: the real DAO source with an hour lasting one second (a day = 24 s), so the test can reach the end
//    of a vote, and a late-vote window of 12 s that may move the end at most 6 s past the first end. Its fingerprint differs, so the page code never accepts it.
//  - reenter-wallet, fee-token, relay: the escrow's attack contracts (tools/escrow/e2e/contracts).
//  - evil-token: a token that, inside its own transfer, tries calls of the test's choice (e2e/contracts/evil-token).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
const ATTACKS = fileURLToPath(new URL('../../escrow/e2e/contracts/', import.meta.url));
const OWN = fileURLToPath(new URL('./contracts/', import.meta.url));
export const FAST_HOUR = 'const HOUR_MS: u64 = 1000; // TEST ONLY fast clock';
export const FAST_LATE = 'const LATE_MS: u64 = 12 * HOUR_MS; // TEST ONLY: 12 s';
export const FAST_MOST = 'const MAX_EXTEND_MS: u64 = 6 * HOUR_MS; // TEST ONLY: 6 s';

function compile(dir, name) {
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}

export function buildFastDao() {
  const dir = join(CONTRACT, 'build', 'test-contracts', 'fast-dao');
  mkdirSync(dir, { recursive: true });
  cpSync(join(CONTRACT, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const file = join(dir, 'assembly', 'DaoVoting.ts');
  const src = readFileSync(file, 'utf8');
  const hour = 'const HOUR_MS: u64 = 3600 * 1000;';
  if (!src.includes(hour)) throw new Error('DaoVoting.ts no longer has the HOUR_MS line the fast test build changes');
  // the late-vote window and the 72-hour limit, made wide and short enough to hit with real blocks: 12 s and 6 s
  const late = 'const LATE_MS: u64 = HOUR_MS;';
  const most = 'const MAX_EXTEND_MS: u64 = 72 * HOUR_MS;';
  if (!src.includes(late) || !src.includes(most)) throw new Error('DaoVoting.ts no longer has the LATE_MS / MAX_EXTEND_MS lines the fast test build changes');
  writeFileSync(file, src.replace(hour, FAST_HOUR).replace(late, FAST_LATE).replace(most, FAST_MOST));
  return compile(dir, 'fast-dao');
}

export function buildAttackContract(name) {
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(name === 'evil-token' ? OWN : ATTACKS, name, 'assembly'), join(dir, 'assembly'), { recursive: true });
  return compile(dir, name);
}
