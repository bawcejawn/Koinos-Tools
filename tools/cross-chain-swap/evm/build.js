// Compiles HtlcSwap.sol with the pinned solc (0.8.28, optimizer on, 200 runs, evmVersion paris so it runs on
// every EVM chain) into build/HtlcSwap.json, and checks the deployed (runtime) code against runtime.sha256: the build is
// reproducible, so anyone can check that what a page offers is this source.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const solc = require('solc');
const here = (p) => new URL(p, import.meta.url);

export function compile() {
  const input = {
    language: 'Solidity',
    sources: { 'HtlcSwap.sol': { content: readFileSync(here('HtlcSwap.sol'), 'utf8') } },
    settings: {
      optimizer: { enabled: true, runs: 200 },
      evmVersion: 'paris',
      metadata: { bytecodeHash: 'none' },
      outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.methodIdentifiers'] } },
    },
  };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errors = (out.errors ?? []).filter((e) => e.severity === 'error');
  if (errors.length) throw new Error(errors.map((e) => e.formattedMessage).join('\n'));
  const c = out.contracts['HtlcSwap.sol'].HtlcSwap;
  return { compiler: solc.version(), abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, runtime: `0x${c.evm.deployedBytecode.object}`, methods: c.evm.methodIdentifiers };
}

if (process.argv[1] && new URL(`file://${process.argv[1]}`).pathname === here('build.js').pathname) {
  const built = compile();
  const sha = createHash('sha256').update(Buffer.from(built.runtime.slice(2), 'hex')).digest('hex');
  mkdirSync(here('build/'), { recursive: true });
  writeFileSync(here('build/HtlcSwap.json'), `${JSON.stringify(built, null, 2)}\n`);
  console.log(`built build/HtlcSwap.json with ${built.compiler}: runtime code sha256 ${sha}`);
  let want = '';
  try { want = readFileSync(here('runtime.sha256'), 'utf8').trim(); } catch {}
  if (want && want !== sha) {
    console.error(`runtime.sha256 says ${want}: the build differs`);
    process.exitCode = 1;
  }
}
