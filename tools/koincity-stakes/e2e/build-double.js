// Builds the TEST ONLY KoinCity stand-in (e2e/contracts/koincity-double) with the community polls contract's
// pinned compiler (AssemblyScript 0.27.29, @koinos/sdk-as 1.5.1), into a git-ignored build folder.
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const COMPILER = fileURLToPath(new URL('../../community-polls/contract/', import.meta.url));
const SOURCE = fileURLToPath(new URL('./contracts/koincity-double/', import.meta.url));

export function buildKoinCityDouble() {
  const dir = join(SOURCE, 'build');
  mkdirSync(dir, { recursive: true });
  const out = join(dir, 'koincity-double.wasm');
  const asc = join(COMPILER, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(SOURCE, 'assembly', 'index.ts'), '--config', join(COMPILER, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: COMPILER, stdio: 'pipe' });
  return readFileSync(out);
}
