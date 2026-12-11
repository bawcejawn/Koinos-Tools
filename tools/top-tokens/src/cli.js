// Adds one snapshot of the ticker board to snapshots.json (READ ONLY: nothing is signed or sent):
//   npm run top-tokens -- [--file site/top-tokens/snapshots.json] [--node <url>]
// Run by hand or by a job runner on your own computer, once a day or more (never by GitHub Actions: CLAUDE.md rule 6).
// The page compares today's prices with the snapshot from about a week ago.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { candidates, readChainId, readDepth } from '../../pool-depth/src/depth.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';
import { addSnapshot, boardRows, decimalsOf, emptySnapshots, parseSnapshots, snapshotOf } from './top-tokens.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const DEFAULT_FILE = join(ROOT, 'site', 'top-tokens', 'snapshots.json');
const TOKEN_LIST = join(ROOT, 'site', 'token-list', 'mainnet.json');
const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

/** Reads the board from the first node that answers as mainnet and adds a snapshot. Returns the new file. */
export async function takeSnapshot({ tokenList, file, nodes = NODES, now = Date.now, fetchFn = globalThis.fetch, log = console.log }) {
  const c = candidates(tokenList);
  let last = null;
  for (const url of nodes) {
    try {
      if (!isMainnetChainId(await readChainId(url, { fetchFn }))) throw new Error('not Koinos mainnet');
      const { pools, problems } = await readDepth({ url, afpTokens: c.afpTokens, koindxPairs: c.koindxPairs, fetchFn });
      if (!pools.length) throw new Error(`no pool could be read (${problems.length} problems)`);
      const rows = boardRows(pools, { symbols: c.symbols, decimals: decimalsOf(tokenList) });
      log(`Read ${rows.length} tokens from ${url} (${problems.length} pools could not be read).`);
      return addSnapshot(file, snapshotOf(rows, now()));
    } catch (e) {
      last = e;
      log(`${url}: ${String(e.message).slice(0, 200)}`);
    }
  }
  throw new Error(`No node could be read: ${last?.message}`);
}

async function main() {
  const { values } = parseArgs({ options: { file: { type: 'string', default: DEFAULT_FILE }, node: { type: 'string', multiple: true } } });
  for (const n of values.node ?? []) if (!/^https?:\/\//.test(n)) throw new Error(`--node must be a web address: ${n}`);
  const before = existsSync(values.file) ? parseSnapshots(JSON.parse(readFileSync(values.file, 'utf8'))) : emptySnapshots();
  const after = await takeSnapshot({ tokenList: JSON.parse(readFileSync(TOKEN_LIST, 'utf8')), file: before, nodes: values.node?.length ? values.node : NODES });
  writeFileSync(values.file, `${JSON.stringify(after)}\n`);
  console.log(`Wrote ${after.snapshots.length} snapshots to ${values.file}`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
