// Chain memory: the whole-chain contract scan of Koinos mainnet, kept in this repo as open files.
// data/mainnet/contract-index.json  koinos-contract-index/1: every contract ever uploaded, its first
//                                   upload, how many times it was uploaded, its code fingerprint and,
//                                   when it answers like a token, its symbol, name and decimals.
// data/mainnet/uploads.jsonl        one line per upload (first uploads and upgrades), oldest first.
// data/mainnet/scan-progress.json   where the scan stopped (head block and its id).
// Made by `npm run contract-scan` on Carl's own node (read only). Nothing here is private: it is all
// public chain data. This file is the Node.js loader; the pure functions are in summary.js.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readContractIndex } from '../../abi-registry/src/from-index.js';
import { parseUploads, summarize as summarizeParts } from './summary.js';

export { KOINDX_LP_SYMBOL } from './summary.js';
export const DATA_DIR = fileURLToPath(new URL('../data/mainnet/', import.meta.url));

export function loadMemory(dir = DATA_DIR) {
  const index = readContractIndex(`${dir}/contract-index.json`);
  const uploads = parseUploads(readFileSync(`${dir}/uploads.jsonl`, 'utf8'));
  const progress = JSON.parse(readFileSync(`${dir}/scan-progress.json`, 'utf8'));
  return { index, uploads, progress };
}

// The headline numbers that the docs quote. Tests check the docs against these.
export function summarize({ index, uploads }) {
  return summarizeParts(index, uploads);
}
