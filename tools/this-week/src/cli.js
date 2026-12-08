// The scheduled "This week on Koinos" update (run by .github/workflows/pages.yml every 30 minutes, and by anyone):
//   npm run this-week -- [--out site/this-week/data] [--previous <week.json URL or file>] [--budget 150] [--no-koindx]
// The Pages build first downloads the published week.json into --out and passes it as --previous, so when this step
// fails or is stopped the earlier file is published again (nothing is lost).
// Reads the irreversible mainnet blocks since the last run, the Koinos Fund, names for the busiest contracts, and
// once a day KoinDX's public pair list, then writes week.json into --out (without --out it only prints).
// READ ONLY: chain reads go through the starter kit's client, which refuses anything that writes.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createReader } from '../../kit/src/chain-read.js';
import { knownLabels } from '../../chain-memory/src/summary.js';
import { FUND, addSnapshot, emptyState, koindxPairsFrom, summarizeWeek, updateWeek, validateWeek } from './this-week.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const SITE_DIR = join(ROOT, 'site');
export const KOINDX_PAIRS = 'https://api.koindx.com/v2/pairs';

/** The previous file: from the published site (https only) or a file. Missing (404) or damaged starts a new one. */
export async function loadPrevious(source, { fetchImpl = globalThis.fetch, log = console.log, tries = 3, waitMs = 2000 } = {}) {
  if (!source) return emptyState();
  const check = (file) => {
    const problems = validateWeek(file);
    if (problems.length) { log(`The earlier file is damaged (${problems[0]}): starting a new one.`); return emptyState(); }
    return file;
  };
  if (!/^https:\/\//.test(source)) return check(JSON.parse(readFileSync(source, 'utf8')));
  for (let i = 1; i <= tries; i += 1) {
    try {
      const res = await fetchImpl(source, { signal: AbortSignal.timeout(15_000) });
      if (res.status === 404) { log('No earlier file was published yet: starting a new one.'); return emptyState(); }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return check(await res.json());
    } catch (e) {
      log(`Could not read the earlier file (try ${i} of ${tries}): ${e.message}`);
      if (i < tries) await new Promise((r) => setTimeout(r, waitMs * i));
    }
  }
  log('WARNING: starting a new file, the earlier one could not be read.');
  return emptyState();
}

/** Names we trust, from this site's own checked files: address -> plain name. */
export function knownNames(siteDir = SITE_DIR) {
  const read = (p) => { try { return JSON.parse(readFileSync(join(siteDir, p), 'utf8')); } catch { return null; } };
  const labels = knownLabels({ known: read('known-contracts/mainnet.json'), tokenList: read('token-list/mainnet.json'), audit: read('known-contracts/code-audit.json') });
  const out = { [FUND]: 'Koinos Fund' };
  for (const [address, v] of labels) out[address] = v.name;
  return out;
}

/** KoinDX's public pair list, every page (at most 11), within one time limit. Throws when it cannot be read. */
export async function readKoindx(fetchImpl = globalThis.fetch, limitMs = 60_000) {
  const all = [];
  const signal = AbortSignal.timeout(limitMs);
  for (let page = 1; page < 12; page += 1) {
    const res = await fetchImpl(`${KOINDX_PAIRS}?pageSize=100&page=${page}`, { signal });
    if (!res.ok) throw new Error(`KoinDX answered HTTP ${res.status}`);
    const j = await res.json();
    const got = Array.isArray(j?.result) ? j.result : [];
    all.push(...got);
    if (got.length < 100) break;
  }
  return koindxPairsFrom(all);
}

/** True when the last KoinDX snapshot is 20 hours old or more (one a day is all the page uses). */
export const snapshotDue = (state, now) => {
  const last = (state.koindx || [])[state.koindx.length - 1];
  return !last || now - Date.parse(last.at) >= 20 * 3600e3;
};

export async function run({ previous, rpc, known, koindx = true, fetchImpl = globalThis.fetch, now = Date.now(), budgetMs = 150_000, log = console.log }) {
  const state = await updateWeek({ rpc, state: previous, known, now, budgetMs, log });
  if (koindx && snapshotDue(state, now)) {
    try {
      if (addSnapshot(state, await readKoindx(fetchImpl), now)) log('KoinDX: saved today\'s snapshot.');
    } catch (e) { log(`KoinDX could not be read: ${e.message}`); }
  }
  const problems = validateWeek(state);
  if (problems.length) throw new Error(`refusing to write a damaged file: ${problems[0]}`);
  return state;
}

async function main() {
  const { values } = parseArgs({
    options: {
      out: { type: 'string' },
      previous: { type: 'string' },
      budget: { type: 'string', default: '150' },
      'no-koindx': { type: 'boolean', default: false },
    },
  });
  const budget = Number(values.budget);
  if (!Number.isFinite(budget) || budget < 10 || budget > 1800) throw new Error('--budget is seconds, 10 to 1800');
  // a read already started can run past the budget by at most one time limit
  const reader = createReader({ network: 'mainnet', timeoutMs: 20_000, retries: 1 });
  const previous = await loadPrevious(values.previous);
  const state = await run({ previous, rpc: reader.call, known: knownNames(), koindx: !values['no-koindx'], budgetMs: budget * 1000 });
  // written first, and only whole (a .part file renamed): a later failure never leaves a half file or no file
  if (values.out) {
    mkdirSync(values.out, { recursive: true });
    const file = join(values.out, 'week.json');
    writeFileSync(`${file}.part`, `${JSON.stringify(state)}\n`);
    renameSync(`${file}.part`, file);
    console.log(`Wrote ${file}`);
  }
  try {
    const w = summarizeWeek(state, Date.now());
    if (w) console.log(`Week ${w.from} to ${w.to}: ${w.tx} transactions, ${w.wallets} active wallets, ${w.fund ? w.fund.length : '?'} open fund proposals.`);
  } catch (e) { console.log(`(summary not shown: ${e.message})`); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => {
    console.error(`this-week: ${e.message}`);
    process.exit(1);
  });
}
