// Builds the egg hunt end-to-end test's TEST ONLY contracts with the egg hunt's own pinned compiler, under
// contract/build/test-contracts (git-ignored). Never deployed anywhere but a local test chain: the escrow's attack
// contracts (a relay, tokens that take a fee or an extra tax, a token that tries to grab another token).
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
const ATTACKS = fileURLToPath(new URL('../../escrow/e2e/contracts/', import.meta.url));

export function buildAttackContract(name) {
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(ATTACKS, name, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}
