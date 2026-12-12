// Compiles HtlcSwap.sol (and HtlcSwapFee.sol, A Few Pools' fee version: build/HtlcSwapFee.json, runtime-fee.sha256)
// with the pinned solc (0.8.28, optimizer on, 200 runs, evmVersion paris so it runs on
// every EVM chain) into build/HtlcSwap.json, and checks the deployed (runtime) code against runtime.sha256: the build is
// reproducible, so anyone can check that what a page offers is this source.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const solc = require('solc');
const here = (p) => new URL(p, import.meta.url);

export function compile(name = 'HtlcSwap', file = here(`${name}.sol`)) {
  const input = {
    language: 'Solidity',
    sources: { [`${name}.sol`]: { content: readFileSync(file, 'utf8') } },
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
  const c = out.contracts[`${name}.sol`][name];
  return { compiler: solc.version(), abi: c.abi, bytecode: `0x${c.evm.bytecode.object}`, runtime: `0x${c.evm.deployedBytecode.object}`, methods: c.evm.methodIdentifiers };
}

// A Few Pools' EVM escrow (tools/escrow/evm, afp-escrow-fee/3) is built here too: same pinned compiler and settings.
export const ESCROW_SOL = here('../../escrow/evm/EscrowFee.sol');
export const ESCROW_SHA = here('../../escrow/evm/runtime-fee.sha256');
// A Few Pools' EVM offer board (tools/escrow/evm/OfferBoard.sol, afp-board/1) too.
export const BOARD_SOL = here('../../escrow/evm/OfferBoard.sol');
export const BOARD_SHA = here('../../escrow/evm/runtime-board.sha256');
// AB-151: the creation code a page may deploy (HtlcSwap only: it has no constructor arguments) is pinned too.
const CREATION = { HtlcSwap: 'creation.sha256' };
const BUILDS = [['HtlcSwap', 'runtime.sha256'], ['HtlcSwapFee', 'runtime-fee.sha256'], ['EscrowFee', ESCROW_SHA, ESCROW_SOL], ['OfferBoard', BOARD_SHA, BOARD_SOL]];

if (process.argv[1] && new URL(`file://${process.argv[1]}`).pathname === here('build.js').pathname) {
  mkdirSync(here('build/'), { recursive: true });
  for (const [name, shaFile, file] of BUILDS) {
    const built = compile(name, file);
    const sha = createHash('sha256').update(Buffer.from(built.runtime.slice(2), 'hex')).digest('hex');
    writeFileSync(here(`build/${name}.json`), `${JSON.stringify(built, null, 2)}\n`);
    console.log(`built build/${name}.json with ${built.compiler}: runtime code sha256 ${sha}`);
    let want = '';
    try { want = readFileSync(here(shaFile), 'utf8').trim(); } catch {}
    if (want && want !== sha) {
      console.error(`${shaFile} says ${want}: the build differs`);
      process.exitCode = 1;
    }
    if (CREATION[name]) {
      const csha = createHash('sha256').update(Buffer.from(built.bytecode.slice(2), 'hex')).digest('hex');
      const cwant = readFileSync(here(CREATION[name]), 'utf8').trim();
      if (cwant !== csha) {
        console.error(`${CREATION[name]} says ${cwant}: the creation code differs (${csha})`);
        process.exitCode = 1;
      }
    }
  }
}
