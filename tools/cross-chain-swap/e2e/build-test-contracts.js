// Builds the cross-chain swap end-to-end test's TEST ONLY contracts (git-ignored, local chains only):
//  - fast-htlc: the real Koinos lock source with one change, a minimum lock time of 1 second instead of 1 hour,
//    so the test can reach a deadline and refund. Its fingerprint differs, so the page code never accepts it.
//  - reenter-wallet, fee-token: the escrow's Koinos attack contracts (tools/escrow/e2e/contracts).
//  - the EVM test tokens and the reentering receiver (e2e/evm-contracts/TestTokens.sol), compiled with the pinned solc.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const CONTRACT = fileURLToPath(new URL('../contract/', import.meta.url));
const EVM = fileURLToPath(new URL('../evm/', import.meta.url));
const ATTACKS = fileURLToPath(new URL('../../escrow/e2e/contracts/', import.meta.url));
export const FAST_MIN = 'const MIN_MS: u64 = 1000; // TEST ONLY: 1 second';

function compile(dir, name) {
  const out = join(dir, `${name}.wasm`);
  const asc = join(CONTRACT, 'node_modules', 'assemblyscript', 'bin', 'asc.js');
  execFileSync(process.execPath, [asc, join(dir, 'assembly', 'index.ts'), '--config', join(CONTRACT, 'asconfig.json'), '--target', 'release', '--outFile', out], { cwd: CONTRACT, stdio: 'pipe' });
  return readFileSync(out);
}

export function buildFastHtlc() {
  const dir = join(CONTRACT, 'build', 'test-contracts', 'fast-htlc');
  mkdirSync(dir, { recursive: true });
  cpSync(join(CONTRACT, 'assembly'), join(dir, 'assembly'), { recursive: true });
  const file = join(dir, 'assembly', 'Htlc.ts');
  const src = readFileSync(file, 'utf8');
  const line = 'const MIN_MS: u64 = 3600 * 1000;';
  if (!src.includes(line)) throw new Error('Htlc.ts no longer has the MIN_MS line the fast test build changes');
  writeFileSync(file, src.replace(line, FAST_MIN).replace('"the deadline must be at least 1 hour away"', '"the deadline must be at least 1 second away (TEST BUILD)"'));
  return compile(dir, 'fast-htlc');
}

export function buildAttackContract(name) {
  const dir = join(CONTRACT, 'build', 'test-contracts', name);
  mkdirSync(dir, { recursive: true });
  cpSync(join(ATTACKS, name, 'assembly'), join(dir, 'assembly'), { recursive: true });
  return compile(dir, name);
}

export function buildEvmTestContracts() {
  const solc = createRequire(join(EVM, 'package.json'))('solc');
  const input = {
    language: 'Solidity',
    sources: { 'TestTokens.sol': { content: readFileSync(new URL('./evm-contracts/TestTokens.sol', import.meta.url), 'utf8') } },
    settings: { evmVersion: 'paris', optimizer: { enabled: true, runs: 200 }, outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const c = out.contracts['TestTokens.sol'];
  return Object.fromEntries(Object.entries(c).map(([k, v]) => [k, `0x${v.evm.bytecode.object}`]));
}
