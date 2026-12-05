// Builds the escrow's TEST-ONLY attack contracts (e2e/contracts/*) with the escrow's own pinned compiler.
// The sources are copied under contract/build/ (git-ignored) so they find the same @koinos/sdk-as.
// Used by escrow.e2e.js; never deployed anywhere but a local test chain.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
const SOURCES = fileURLToPath(new URL('./contracts/', import.meta.url));

export function buildTestContract(name) {
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(SOURCES, name, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}
