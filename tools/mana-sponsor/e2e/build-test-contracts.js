// Builds the Mana sponsor end-to-end test's TEST ONLY contracts with the station's own pinned compiler, under
// contract/build/test-contracts (git-ignored). Never deployed anywhere but a local test chain.
//  - fee-token: a token that keeps 1% of every transfer (the station must refuse a payment that arrives short).
//  - relay: passes one call on to another contract (used to call the station's authorize from a contract).
// Both are the escrow test's contracts (tools/escrow/e2e/contracts).
//  - vault: a stand-in staking vault (pulls an approved amount), for the paired-approval tests (e2e/contracts/vault).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
const ATTACKS = fileURLToPath(new URL('../../escrow/e2e/contracts/', import.meta.url));
const OWN = fileURLToPath(new URL('./contracts/', import.meta.url));

export function buildTestContract(name) {
  if (!['fee-token', 'relay', 'vault'].includes(name)) throw new Error(`no test contract ${name}`);
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(name === 'vault' ? OWN : ATTACKS, name, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}
