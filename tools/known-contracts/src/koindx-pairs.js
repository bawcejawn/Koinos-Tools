// Every KoinDX pair on Koinos mainnet and its two tokens, in one open file:
// site/known-contracts/koindx-pairs.json (koinos-koindx-pairs/1). The token report card uses it to find EVERY
// pool a token sits in (UP alone is in dozens of KoinDX pairs), not just its pair with KOIN.
//
// How it is made: chain memory lists every contract whose token symbol is KOINDX-LP (a KoinDX pair is also its
// own LP token). For each pair not in the file yet, `get_tokens` on the pair says its two tokens. A pair's
// tokens never change, so a run only reads new pairs. READ ONLY: chain.read_contract only.
// Node 22+ and browsers (validatePairs, pairsWith); the CLI needs Node.

import { fieldMap } from '../../swap-quote/src/proto.js';
import { ENTRY, readContract, rpc } from '../../swap-quote/src/chain.js';

export const STANDARD = 'koinos-koindx-pairs/1';
export const SITE_PATH = 'known-contracts/koindx-pairs.json';
export const LP_SYMBOL = 'KOINDX-LP';
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

/** Problems with a pairs file ([] when it can be used). */
export function validatePairs(file) {
  const problems = [];
  if (file?.standard !== STANDARD) problems.push('wrong standard');
  if (typeof file?.chainId !== 'string') problems.push('no chainId');
  if (!file?.pairs || typeof file.pairs !== 'object' || Array.isArray(file.pairs)) return [...problems, 'no pairs'];
  for (const [pair, tokens] of Object.entries(file.pairs)) {
    if (!ADDRESS.test(pair)) problems.push(`bad pair address ${pair.slice(0, 40)}`);
    if (!Array.isArray(tokens) || tokens.length !== 2 || !tokens.every((t) => ADDRESS.test(String(t))) || tokens[0] === tokens[1]) problems.push(`${pair.slice(0, 40)}: bad tokens`);
  }
  return problems;
}

/** The KoinDX pairs that hold `token`: [{ pair, tokens: [a, b] }]. */
export function pairsWith(file, token) {
  if (!file?.pairs) return [];
  return Object.entries(file.pairs).filter(([, t]) => t[0] === token || t[1] === token).map(([pair, tokens]) => ({ pair, tokens: [...tokens] }));
}

/** Every KoinDX pair contract in a chain memory index (koinos-contract-index/1). */
export function pairsInMemory(index) {
  return (index?.contracts ?? []).filter((c) => c.token?.symbol === LP_SYMBOL).map((c) => c.address);
}

/**
 * Adds every pair in chain memory that `previous` does not have yet. call: swap-quote's rpc().
 * Returns { file, added, failed } and never throws for one pair (it is tried again next run).
 */
export async function refreshPairs({ index, previous = null, call, now = () => new Date(), concurrency = 2, deadline = Infinity }) {
  const pairs = { ...(previous && validatePairs(previous).length === 0 && previous.chainId === index.chainId ? previous.pairs : {}) };
  const todo = pairsInMemory(index).filter((p) => !pairs[p]);
  const failed = [];
  let added = 0;
  let next = 0;
  const worker = async () => {
    while (next < todo.length && Date.now() < deadline) {
      const pair = todo[next++];
      try {
        const t = fieldMap(await readContract(call, pair, ENTRY.getTokens));
        const tokens = [t.address(1), t.address(2)];
        if (tokens[0] === tokens[1]) throw new Error('same token twice');
        pairs[pair] = tokens;
        added += 1;
      } catch {
        failed.push(pair);
      }
    }
  };
  await Promise.all(Array.from({ length: concurrency }, worker));
  const sorted = Object.fromEntries(Object.keys(pairs).sort().map((k) => [k, pairs[k]]));
  return {
    file: { standard: STANDARD, chainId: index.chainId, scannedTo: index.scannedTo ?? null, updated: now().toISOString().slice(0, 10), pairs: sorted },
    added,
    failed,
  };
}

// CLI: npm run koindx-pairs -- [--memory <chain memory folder>] [--out <file>] [--previous <url or file>] [--node <url>]
if (typeof process !== 'undefined' && process.argv?.[1] && import.meta.url === (await import('node:url')).pathToFileURL(process.argv[1]).href) {
  const { readFileSync, writeFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const arg = (name, fallback) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : fallback; };
  const root = fileURLToPath(new URL('../../../', import.meta.url));
  const memoryDir = arg('--memory', `${root}tools/chain-memory/data/mainnet`);
  const out = arg('--out', `${root}site/${SITE_PATH}`);
  const index = JSON.parse(readFileSync(`${memoryDir.replace(/\/$/, '')}/contract-index.json`, 'utf8'));
  // What the repo has, plus what the site published last time (either may be missing or damaged).
  const load = async (where) => {
    try {
      const f = /^https:\/\//.test(where) ? await (await fetch(where, { cache: 'no-cache' })).json() : JSON.parse(readFileSync(where, 'utf8'));
      return validatePairs(f).length === 0 && f.chainId === index.chainId ? f : null;
    } catch {
      return null;
    }
  };
  const mine = await load(out);
  const published = arg('--previous') ? await load(arg('--previous')) : null;
  const previous = mine || published ? { standard: STANDARD, chainId: index.chainId, pairs: { ...published?.pairs, ...mine?.pairs } } : null;
  const call = rpc([arg('--node', 'https://api.koinos.io')], { timeoutMs: 15_000 });
  const { file, added, failed } = await refreshPairs({ index, previous, call, deadline: Date.now() + Number(arg('--minutes', '4')) * 60_000 });
  const problems = validatePairs(file);
  if (problems.length) {
    console.error(problems.slice(0, 10).join('\n'));
    process.exit(1);
  }
  writeFileSync(out, `${JSON.stringify(file, null, 1)}\n`);
  console.log(`${Object.keys(file.pairs).length} KoinDX pairs (${added} new${failed.length ? `, ${failed.length} not read, tried again next run` : ''}).`);
}
