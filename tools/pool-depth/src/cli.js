// The scheduled pool depth check (run by .github/workflows/pages.yml every 30 minutes, and by anyone):
//   npm run pool-depth -- [--out site/pool-depth/data] [--previous <history.json URL or file>] [--node <url>]
// Reads every KOIN pool on A Few Pools and KoinDX from mainnet, adds one entry to the history, and writes
// latest.json and history.json into --out (without --out it only prints). READ ONLY: nothing is signed or sent.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  MAINNET, MAINNET_CHAIN_ID, appendHistory, candidates, describeDrop, emptyHistory, findDrops, formatKoin,
  historyEntry, latestFile, parseHistory, poolName, readChainId, readDepth, VENUE,
} from './depth.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const DEFAULT_TOKEN_LIST = join(ROOT, 'site', 'token-list', 'mainnet.json');
export const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];

/** The previous history: from the published site (https only) or a file. Missing (404) starts a new one. */
export async function loadPrevious(source, { fetchImpl = globalThis.fetch, log = console.log, tries = 3, waitMs = 2000 } = {}) {
  if (!source) return emptyHistory();
  if (!/^https:\/\//.test(source)) return parseHistory(JSON.parse(readFileSync(source, 'utf8')));
  for (let i = 1; i <= tries; i += 1) {
    try {
      const res = await fetchImpl(source, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) {
        log('No earlier history was published yet: starting a new one.');
        return emptyHistory();
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parseHistory(await res.json());
    } catch (e) {
      log(`Could not read the earlier history (try ${i} of ${tries}): ${e.message}`);
      if (i < tries) await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
  log('WARNING: starting a new history, the earlier one could not be read.');
  return emptyHistory();
}

/** One check: the first node that answers as mainnet is read. Returns { latest, history }. */
export async function runCheck({ tokenList, previous, nodes = NODES, now = Date.now, fetchFn = globalThis.fetch, log = console.log }) {
  const c = candidates(tokenList);
  let lastError = null;
  for (const url of nodes) {
    try {
      if (!isMainnetChainId(await readChainId(url, { fetchFn }))) throw new Error('not Koinos mainnet');
      const { pools, problems } = await readDepth({ url, afpTokens: c.afpTokens, koindxPairs: c.koindxPairs, fetchFn });
      if (pools.length === 0) throw new Error(`no pool could be read (${problems.length} problems)`);
      const t = now();
      const drops = findDrops(previous, pools, t);
      const history = appendHistory(previous, historyEntry(t, pools));
      log(`Read ${pools.length} KOIN pools from ${url} (${problems.length} could not be read).`);
      return { latest: latestFile({ t, pools, problems, drops, symbols: c.symbols }), history, pools, drops, symbols: c.symbols };
    } catch (e) {
      lastError = e;
      log(`${url}: ${String(e.message).slice(0, 200)}`);
    }
  }
  throw new Error(`No node could be read: ${lastError?.message}`);
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      previous: { type: 'string' },
      node: { type: 'string', multiple: true },
      'token-list': { type: 'string', default: DEFAULT_TOKEN_LIST },
    },
  });
  for (const n of values.node ?? []) if (!/^https?:\/\//.test(n)) throw new Error(`--node must be a web address: ${n}`);
  const tokenList = JSON.parse(readFileSync(values['token-list'], 'utf8'));
  const previous = await loadPrevious(values.previous);
  const r = await runCheck({ tokenList, previous, nodes: values.node?.length ? values.node : NODES });
  for (const p of r.pools.slice(0, 40)) console.log(`  ${VENUE[p.venue].padEnd(12)} ${poolName(p, r.symbols).padEnd(24)} ${formatKoin(Number(p.koin / 100_000_000n))}`);
  for (const d of r.drops) console.log(`WARNING: ${describeDrop(d, r.pools.find((p) => p.id === d.id), r.symbols)}`);
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    writeFileSync(join(values.out, 'latest.json'), `${JSON.stringify(r.latest)}\n`);
    writeFileSync(join(values.out, 'history.json'), `${JSON.stringify(r.history)}\n`);
    console.log(`Wrote latest.json and history.json to ${values.out}`);
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}

export { MAINNET };
