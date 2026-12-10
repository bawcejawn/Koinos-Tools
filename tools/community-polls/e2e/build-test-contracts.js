// Builds the community polls end-to-end test's TEST ONLY contract with the poll's own pinned compiler, under
// contract/build/test-contracts (git-ignored). Never deployed anywhere but a local test chain.
//  - short-window: the real poll source with two changes, a notice of 2 seconds and an upgrade window of 4 seconds
//    instead of 24 hours each, so
//    the test can see an upload refused after the window closes. Its fingerprint differs, so the page code never
//    accepts it.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
export const SHORT_WINDOW = 'const UPGRADE_WINDOW_MS: u64 = 4000; // TEST ONLY short window';
export const SHORT_NOTICE = 'const UPGRADE_NOTICE_MS: u64 = 2000; // TEST ONLY short notice';

export function buildShortWindowPoll() {
  const dir = join(CONTRACT, 'build', 'test-contracts', 'short-window');
  mkdirSync(dir, { recursive: true });
  cpSync(join(CONTRACT, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const file = join(dir, 'assembly', 'Polls.ts');
  const src = readFileSync(file, 'utf8');
  const line = 'const UPGRADE_WINDOW_MS: u64 = 24 * 3600 * 1000;';
  if (!src.includes(line)) throw new Error('Polls.ts no longer has the UPGRADE_WINDOW_MS line the test build changes');
  const notice = 'const UPGRADE_NOTICE_MS: u64 = 24 * 3600 * 1000;';
  if (!src.includes(notice)) throw new Error('Polls.ts no longer has the UPGRADE_NOTICE_MS line the test build changes');
  writeFileSync(file, src.replace(line, SHORT_WINDOW).replace(new RegExp(`${notice.replace(/[*()]/g, '\\$&')}.*`), SHORT_NOTICE));
  const out = join(dir, 'short-window.wasm');
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}

// The escrow's TEST ONLY attack contracts (tools/escrow/e2e/contracts), built with the poll's own pinned compiler.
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
