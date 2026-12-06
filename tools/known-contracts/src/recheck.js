// Re-checks the known contracts list against Koinos mainnet: each contract's code fingerprint, read
// with get_contract_metadata. READ ONLY: nothing is signed or sent, and no key is used.
//
//   npm run known-contracts:recheck
//   node tools/known-contracts/src/recheck.js --node https://your-node --list path/to/list.json
//
// Exits with code 1 when a contract is gone, can't be read, or changed code without being marked
// "updatesOften" (a change there is printed, and the list should be updated, but it is expected).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readChainId } from '../../upgrade-transparency/src/upgrades.js';
import { recheck, validateKnown } from './known.js';

export const DEFAULT_LIST = fileURLToPath(new URL('../../../site/known-contracts/mainnet.json', import.meta.url));
export const DEFAULT_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

/** Returns { ok, lines }. */
export async function run({ list, nodes = DEFAULT_NODES, options = {} }) {
  const problems = validateKnown(list);
  if (problems.length) return { ok: false, lines: problems.map((p) => `list: ${p}`) };
  let url = null;
  for (const n of nodes) {
    try {
      if (await readChainId(n, options) === list.chainId) {
        url = n;
        break;
      }
    } catch { /* next node */ }
  }
  if (!url) return { ok: false, lines: ['No node on the list\'s chain answered.'] };
  const results = await recheck(url, list, options);
  const bad = results.filter((r) => r.status === 'gone' || r.status === 'error' || (r.status === 'changed' && !r.entry.updatesOften));
  return { ok: bad.length === 0, lines: [`Node: ${url}`, ...results.map((r) => `${r.status.padEnd(9)} ${r.text}`)] };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const arg = (name) => {
    const i = process.argv.indexOf(name);
    return i > 0 ? process.argv[i + 1] : undefined;
  };
  const list = JSON.parse(readFileSync(arg('--list') ?? DEFAULT_LIST, 'utf8'));
  const result = await run({ list, nodes: arg('--node') ? [arg('--node')] : DEFAULT_NODES });
  for (const line of result.lines) console.log(line);
  process.exitCode = result.ok ? 0 : 1;
}
