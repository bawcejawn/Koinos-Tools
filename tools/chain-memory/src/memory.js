// Chain memory: the whole-chain contract scan of Koinos mainnet, kept in this repo as open files.
// data/mainnet/contract-index.json  koinos-contract-index/1: every contract ever uploaded, its first
//                                   upload, how many times it was uploaded, its code fingerprint and,
//                                   when it answers like a token, its symbol, name and decimals.
// data/mainnet/uploads.jsonl        one line per upload (first uploads and upgrades), oldest first.
// data/mainnet/scan-progress.json   where the scan stopped (head block and its id).
// Made by `npm run contract-scan` on Carl's own node (read only). Nothing here is private: it is all
// public chain data. Node.js 22+, no dependencies beyond the repo's own code.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readContractIndex } from '../../abi-registry/src/from-index.js';

export const DATA_DIR = fileURLToPath(new URL('../data/mainnet/', import.meta.url));
export const KOINDX_LP_SYMBOL = 'KOINDX-LP';

export function loadMemory(dir = DATA_DIR) {
  const index = readContractIndex(`${dir}/contract-index.json`);
  // A scan that was stopped and started again can write the same upload twice: keep each one once.
  const lines = [...new Set(readFileSync(`${dir}/uploads.jsonl`, 'utf8').split('\n').map((l) => l.trim()).filter(Boolean))];
  const uploads = lines.map((line) => JSON.parse(line));
  const progress = JSON.parse(readFileSync(`${dir}/scan-progress.json`, 'utf8'));
  return { index, uploads, progress };
}

// The headline numbers that the docs quote. Tests check the docs against these.
export function summarize({ index, uploads }) {
  const contracts = index.contracts;
  const tokens = contracts.filter((c) => c.token);
  const lp = tokens.filter((c) => c.token.symbol === KOINDX_LP_SYMBOL);
  const families = new Map();
  for (const c of contracts) families.set(c.codeSha256, (families.get(c.codeSha256) ?? 0) + 1);
  const bySymbol = new Map();
  for (const c of tokens.filter((t) => t.token.symbol !== KOINDX_LP_SYMBOL)) {
    const key = c.token.symbol.toUpperCase();
    bySymbol.set(key, [...(bySymbol.get(key) ?? []), c.address]);
  }
  return {
    scannedTo: index.scannedTo,
    contracts: contracts.length,
    uploads: uploads.length,
    upgraded: contracts.filter((c) => c.uploads > 1).length,
    mostUploads: Math.max(...contracts.map((c) => c.uploads)),
    codeFamilies: families.size,
    biggestFamilies: [...families.values()].sort((a, b) => b - a).slice(0, 4),
    tokens: tokens.length,
    koindxPairs: lp.length,
    otherTokens: tokens.length - lp.length,
    sharedSymbols: [...bySymbol].filter(([, list]) => list.length > 1).map(([symbol, list]) => ({ symbol, count: list.length })),
  };
}
