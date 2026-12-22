// Builds TEST-ONLY contracts with the DAO wallet's own pinned compiler: its hook token (e2e/contracts/hook-token) and
// the escrow's attack tokens (tools/escrow/e2e/contracts). Sources are copied under contract/build/ (git-ignored) so
// they find the same @koinos/sdk-as. Used by dao-wallet.e2e.js; never deployed anywhere but a local test chain.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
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
