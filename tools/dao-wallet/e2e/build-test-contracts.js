// Builds TEST-ONLY contracts with the DAO wallet's own pinned compiler: its hook token (e2e/contracts/hook-token) and
// the escrow's attack tokens (tools/escrow/e2e/contracts). Sources are copied under contract/build/ (git-ignored) so
// they find the same @koinos/sdk-as. Used by dao-wallet.e2e.js; never deployed anywhere but a local test chain.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
const OWN = fileURLToPath(new URL('./contracts/', import.meta.url));
const ESCROW = fileURLToPath(new URL('../../escrow/e2e/contracts/', import.meta.url));

export function buildTestContract(name) {
  const from = existsSync(join(OWN, name)) ? join(OWN, name) : join(ESCROW, name);
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(from, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}

// TEST ONLY: the real DAO wallet source with a fast clock (an hour lasts 1 s, so a 1-day vote lasts 24 s and the
// waiting time 24 s), a late-vote window of 12 s and a limit of 6 s past the first end, so the test can reach the
// 72-hour rule with real blocks. Its fingerprint differs, so the page code never accepts it.
export const FAST_HOUR = 'const HOUR_MS: u64 = 1000; // TEST ONLY fast clock';
export const FAST_LATE = 'const LATE_MS: u64 = 12 * HOUR_MS; // TEST ONLY: 12 s';
export const FAST_MOST = 'const MAX_EXTEND_MS: u64 = 6 * HOUR_MS; // TEST ONLY: 6 s';

export function buildFastWallet() {
  const dir = join(CONTRACT, 'build', 'test-contracts', 'fast-wallet');
  mkdirSync(dir, { recursive: true });
  cpSync(join(CONTRACT, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const file = join(dir, 'assembly', 'DaoWallet.ts');
  const src = readFileSync(file, 'utf8');
  const lines = ['const HOUR_MS: u64 = 3600 * 1000;', 'const LATE_MS: u64 = HOUR_MS;', 'const MAX_EXTEND_MS: u64 = 72 * HOUR_MS;'];
  for (const l of lines) if (!src.includes(l)) throw new Error(`DaoWallet.ts no longer has the line the fast test build changes: ${l}`);
  writeFileSync(file, src.replace(lines[0], FAST_HOUR).replace(lines[1], FAST_LATE).replace(lines[2], FAST_MOST));
  const out = join(dir, 'fast-wallet.wasm');
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}
