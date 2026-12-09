// Checks the Koinos Nicknames contract on mainnet against what this tool and its tests assume.
// READ ONLY: run by .github/workflows/names.yml and by anyone:  npm run names:recheck
//  - the contract answers name() = "Nicknames" and symbol() = "NICK";
//  - verify_valid_name answers for a new random name, and refuses a bad one in the contract's words;
//  - get_address, get_main_token and get_tokens_by_address answer with the entry points and data
//    this tool uses;
//  - its code fingerprint is still MAINNET_CODE_SHA256. Mainnet runs a build that is not published
//    (no @koinosbox/contracts release, 1.0.0 to 3.0.0, matches it; checked 2026-12-05), so the local
//    chain test uses the newest published build (3.0.0, v3.3.0) and this check guards the interface.
//    A new fingerprint means the contract was upgraded: re-check this tool against it.

import { fileURLToPath } from 'node:url';
import { ENTRY_POINTS, decodeField1 } from '../../token-list/src/token-list.js';
import { DEFAULT_NODES, MAINNET_CHAIN_ID, NICKNAMES_MAINNET, checkAvailable, lookupName, namesOf } from './names.js';
import { readChainId, rpcCall } from '../../mana-calculator/src/chain.js';
import { fromBase64Url } from './names.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

async function readText(node, entry) {
  const r = await rpcCall(node, 'chain.read_contract', { contract_id: NICKNAMES_MAINNET, entry_point: ENTRY_POINTS[entry], args: '' });
  return decodeField1(fromBase64Url(r?.result ?? ''), 'string');
}

// The build the local chain test deploys: @koinosbox/contracts 3.0.0 assembly/nicknames/release.
export const NICKNAMES_WASM_SHA256 = '2333dee00bf3975200cfe0b32ed80391f3159acd342671607206df0f51036b39';
// What mainnet runs (also in site/upgrade-transparency/watchlist.json).
export const MAINNET_CODE_SHA256 = '7b0217ee9cf41f3aef0c0c3c2dc82953733099667287a923355a0a599c1f056b';

export async function recheck({ nodes = DEFAULT_NODES, readCode, log = console.log } = {}) {
  const problems = [];
  const errors = [];
  for (const node of nodes) {
    try {
      if (!isMainnetChainId(await readChainId(node))) throw new Error('not mainnet');
      const info = { name: await readText(node, 'name'), symbol: await readText(node, 'symbol') };
      if (info.name !== 'Nicknames' || info.symbol !== 'NICK') problems.push(`name/symbol on chain are "${info.name}"/"${info.symbol}", expected Nicknames/NICK`);
      const random = `check-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      const free = await checkAvailable(node, random);
      if (!free.ok) problems.push(`verify_valid_name refused a new random name: ${free.text}`);
      const bad = await checkAvailable(node, 'ab');
      if (bad.ok) problems.push('a 2-letter name was not refused');
      const nobody = await lookupName(node, random);
      if (nobody.address !== null) problems.push('get_address found a name nobody can have');
      const none = await namesOf(node, NICKNAMES_MAINNET);
      if (!Array.isArray(none.names)) problems.push('get_tokens_by_address did not answer a list');
      if (readCode) {
        const sha = await readCode(node, NICKNAMES_MAINNET);
        if (sha !== MAINNET_CODE_SHA256) problems.push(`mainnet now runs code ${sha}, not ${MAINNET_CODE_SHA256}: the contract was upgraded; check this tool against it, then update MAINNET_CODE_SHA256`);
        else log(`Code fingerprint is the known mainnet build (${sha}).`);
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
