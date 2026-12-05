// Re-checks the token list against Koinos mainnet: every verified token's symbol and decimals, and
// every Koinos look-alike's symbol, read straight from the token contracts. READ ONLY: nothing is
// signed or sent, and no key is used.
//
//   npm run token-list:recheck                 (uses https://api.koinos.io, then a backup node)
//   node tools/token-list/src/recheck.js --node https://your-node --list path/to/list.json
//
// Exits with code 1 when the list and the chain disagree, or when no node answers.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compareWithChain, readChainId, readTokenInfo, validateList } from './token-list.js';

export const DEFAULT_LIST = fileURLToPath(new URL('../../../site/token-list/mainnet.json', import.meta.url));
export const DEFAULT_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

// Picks the first node that answers and is on the list's chain.
async function pickNode(nodes, chainId, options, log) {
  for (const url of nodes) {
    try {
      const id = await readChainId(url, options);
      if (id === chainId) return url;
      log(`  ${url}: different chain (${id}), skipped`);
    } catch (e) {
      log(`  ${url}: ${e.message}`);
    }
  }
  throw new Error('no node on the list\'s chain answered');
}

// Public nodes limit how fast anyone may read (HTTP 429): retry with growing waits.
async function withRetry(fn, { tries = 5, firstWaitMs = 1000 } = {}) {
  let last;
  for (let i = 0; i < tries; i += 1) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      if (i < tries - 1) await new Promise((r) => setTimeout(r, Math.min(firstWaitMs * 2 ** i, 30_000)));
    }
  }
  throw last;
}

export async function recheck({ list, nodes = DEFAULT_NODES, options = {}, log = console.log } = {}) {
  const errors = validateList(list);
  if (errors.length) return { ok: false, problems: errors.map((e) => `list: ${e}`), notes: [] };
  const url = await pickNode(nodes, list.chainId, options, log);
  log(`Reading from ${url}`);
  const problems = [];
  const notes = [];
  const entries = [
    ...list.tokens.map((t) => ({ kind: 'token', entry: t })),
    ...(list.lookalikes ?? []).filter((l) => l.chain === 'koinos').map((l) => ({ kind: 'look-alike', entry: { address: l.address, symbol: l.symbol } })),
  ];
  for (const { kind, entry } of entries) {
    try {
      const info = await withRetry(() => readTokenInfo(url, entry.address, options), options.retry);
      if (options.pauseMs) await new Promise((r) => setTimeout(r, options.pauseMs));
      const result = compareWithChain(entry, info);
      const label = `${kind} ${entry.symbol} ${entry.address}`;
      for (const p of result.problems) problems.push(`${label}: ${p}`);
      for (const n of result.notes) notes.push(`${label}: ${n}`);
      // The code fingerprint: a known-code token must still run exactly the checked code.
      if (entry.codeSha256 && options.readCode) {
        const code = await withRetry(() => options.readCode(url, entry.address), options.retry);
        if (code !== entry.codeSha256) {
          const text = `code fingerprint on chain is ${code ?? 'none'}, list says ${entry.codeSha256}`;
          if (entry.tier === 'known-code') problems.push(`${label}: ${text}`);
          else notes.push(`${label}: ${text} (its code changed)`);
        }
      }
      log(`  ${result.problems.length ? 'MISMATCH' : 'ok      '} ${label} (chain: ${JSON.stringify(info.symbol)}, ${info.decimals} decimals, ${JSON.stringify(info.name)})`);
    } catch (e) {
      problems.push(`${kind} ${entry.symbol} ${entry.address}: could not read it (${e.message})`);
    }
  }
  return { ok: problems.length === 0, problems, notes, node: url };
}

function parseArgs(argv) {
  const args = { list: DEFAULT_LIST, nodes: DEFAULT_NODES };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--list') args.list = argv[++i];
    else if (argv[i] === '--node') args.nodes = [argv[++i]];
    else throw new Error(`unknown option ${argv[i]}`);
  }
  return args;
}

// Reads a contract's code fingerprint with koilib (Node).
export async function readCodeSha256(url, address) {
  const { Provider } = await import('koilib');
  const { readCodeInfo } = await import('../../source-verification/src/verify.js');
  return (await readCodeInfo(new Provider([url]), address))?.codeSha256 ?? null;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const list = JSON.parse(readFileSync(args.list, 'utf8'));
    const result = await recheck({ list, nodes: args.nodes, options: { readCode: readCodeSha256, pauseMs: 300 } });
    for (const n of result.notes) console.log(`note: ${n}`);
    for (const p of result.problems) console.error(`PROBLEM: ${p}`);
    console.log(result.ok ? 'The list matches the chain.' : `${result.problems.length} problem(s) found.`);
    process.exitCode = result.ok ? 0 : 1;
  } catch (e) {
    console.error(`Error: ${e.message}`);
    process.exitCode = 1;
  }
}
