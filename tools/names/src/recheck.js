// Checks the Koinos Nicknames contract on mainnet against what this tool and its tests assume.
// READ ONLY: run by .github/workflows/names.yml and by anyone:  npm run names:recheck
//  - the contract answers name() = "Nicknames" and symbol() = "NICK";
//  - verify_valid_name answers for a new random name, and refuses a bad one in the contract's words;
//  - its code fingerprint is the pinned @koinosbox/contracts 3.0.0 nicknames.wasm the local chain
//    test deploys, so the end-to-end test runs exactly mainnet's code.

import { fileURLToPath } from 'node:url';
import { ENTRY_POINTS, decodeField1 } from '../../token-list/src/token-list.js';
import { DEFAULT_NODES, MAINNET_CHAIN_ID, NICKNAMES_MAINNET, checkAvailable } from './names.js';
import { readChainId, rpcCall } from '../../mana-calculator/src/chain.js';
import { fromBase64Url } from './names.js';

async function readText(node, entry) {
  const r = await rpcCall(node, 'chain.read_contract', { contract_id: NICKNAMES_MAINNET, entry_point: ENTRY_POINTS[entry], args: '' });
  return decodeField1(fromBase64Url(r?.result ?? ''), 'string');
}

export const NICKNAMES_WASM_SHA256 = '2333dee00bf3975200cfe0b32ed80391f3159acd342671607206df0f51036b39';

export async function recheck({ nodes = DEFAULT_NODES, readCode, log = console.log } = {}) {
  const problems = [];
  const errors = [];
  for (const node of nodes) {
    try {
      if ((await readChainId(node)) !== MAINNET_CHAIN_ID) throw new Error('not mainnet');
      const info = { name: await readText(node, 'name'), symbol: await readText(node, 'symbol') };
      if (info.name !== 'Nicknames' || info.symbol !== 'NICK') problems.push(`name/symbol on chain are "${info.name}"/"${info.symbol}", expected Nicknames/NICK`);
      const random = `check-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const free = await checkAvailable(node, random);
      if (!free.ok) problems.push(`verify_valid_name refused a new random name: ${free.text}`);
      const bad = await checkAvailable(node, 'ab');
      if (bad.ok) problems.push('a 2-letter name was not refused');
      if (readCode) {
        const sha = await readCode(node, NICKNAMES_MAINNET);
        if (sha !== NICKNAMES_WASM_SHA256) problems.push(`mainnet runs code ${sha}, not the pinned ${NICKNAMES_WASM_SHA256}: the contract was upgraded; update the test contract`);
        else log(`Code fingerprint matches the pinned nicknames.wasm (${sha}).`);
      }
      log(`${node}: checked.`);
      return { ok: problems.length === 0, problems, node };
    } catch (e) {
      errors.push(`${node}: ${e.message}`);
    }
  }
  return { ok: false, problems: [`no node worked: ${errors.join('; ')}`] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { readCodeSha256 } = await import('../../token-list/src/recheck.js');
  const result = await recheck({ readCode: readCodeSha256 });
  for (const p of result.problems) console.error(`PROBLEM: ${p}`);
  console.log(result.ok ? 'The Nicknames contract on mainnet matches.' : `${result.problems.length} problem(s) found.`);
  process.exitCode = result.ok ? 0 : 1;
}
