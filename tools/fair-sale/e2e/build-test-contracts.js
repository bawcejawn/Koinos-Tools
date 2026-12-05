// Builds the fair sale end-to-end test's TEST ONLY contracts with the sale's own pinned compiler, under
// contract/build/test-contracts (git-ignored). Never deployed anywhere but a local test chain.
//  - fast-sale: the real sale source with one change, an hour lasting one second (a day = 24 s), so the test
//    can reach the end of a sale. Its fingerprint differs, so the page code never accepts it.
//  - reenter-wallet, fee-token: the escrow's attack contracts (tools/escrow/e2e/contracts).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
const ATTACKS = fileURLToPath(new URL('../../escrow/e2e/contracts/', import.meta.url));
export const FAST_HOUR = 'const HOUR_MS: u64 = 1000; // TEST ONLY fast clock';

function compile(dir, name) {
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}

export function buildFastSale() {
  const dir = join(CONTRACT, 'build', 'test-contracts', 'fast-sale');
  mkdirSync(dir, { recursive: true });
  cpSync(join(CONTRACT, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const file = join(dir, 'assembly', 'FairSale.ts');
  const src = readFileSync(file, 'utf8');
  const hour = 'const HOUR_MS: u64 = 3600 * 1000;';
  if (!src.includes(hour)) throw new Error('FairSale.ts no longer has the HOUR_MS line the fast test build changes');
  writeFileSync(file, src.replace(hour, FAST_HOUR));
  return compile(dir, 'fast-sale');
}

export function buildAttackContract(name) {
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(ATTACKS, name, 'assembly'), join(dir, 'assembly'), { recursive: true });
  return compile(dir, name);
}
