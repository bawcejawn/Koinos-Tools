// Grades the next few tokens and writes site/token-grades/grades.json (roadmap item 64). READ ONLY.
//
//   npm run token-grades                                   (repo copy: lists every token, grades none)
//   npm run token-grades -- --grade 20 --previous https://koinos-tools.pages.dev/token-grades/grades.json
//        [--memory site/lib/chain-memory/mainnet] [--out site/token-grades/grades.json] [--budget 300] [--node <url>]
//
// A job on the owner's computer runs it before each site update, after the chain memory refresh: it starts from the list the site
// published last time, grades the tokens whose grade is oldest (never-graded first) with the token report
// card, and stops at --grade tokens or --budget seconds, whichever comes first. So the public nodes see a
// few calm reads per run. Nothing is signed or sent.

import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DATA_DIR } from '../../chain-memory/src/memory.js';
import { loadSiteFiles, MAINNET_CHAIN_ID, reportCard } from '../../token-report-card/src/report.js';
import { emptyGrades, entryFromCard, failedEntry, mergeGrades, pickBatch, tokensFromMemory, validateGrades } from './token-grades.js';
import { isMainnetChainId } from '../../kit/src/chain-id.js';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
export const OUT_FILE = join(ROOT, 'site', 'token-grades', 'grades.json');
export const SITE_DIR = join(ROOT, 'site');
export const NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
// Lighter than the page's report card: a scheduled run reads many tokens one after another.
export const RUN_LIMITS = Object.freeze({ historyEntries: 1000, historyMs: 10_000, topHolders: 10, concurrency: 2 });

export const format = (file) => `${JSON.stringify(file, null, 1)}\n`;

const OPTIONS = { '--memory': 'memory', '--out': 'out', '--previous': 'previous', '--grade': 'grade', '--budget': 'budget', '--node': 'node', '--site': 'site' };

export function parseArgs(argv) {
  const args = { memory: DATA_DIR, out: OUT_FILE, previous: null, grade: 0, budget: 300, node: null, site: SITE_DIR };
  for (let i = 0; i < argv.length; i += 2) {
    const key = OPTIONS[argv[i]];
    if (!key || argv[i + 1] === undefined) throw new Error(`unknown option or missing value: ${argv[i]}`);
    args[key] = argv[i + 1];
  }
  for (const key of ['grade', 'budget']) {
    const n = Number(args[key]);
    if (!Number.isInteger(n) || n < 0 || n > 400) throw new Error(`--${key} must be a whole number from 0 to 400`);
    args[key] = n;
  }
  if (args.node && !/^https?:\/\//.test(args.node)) throw new Error('--node must be an http(s) address');
  if (args.previous && !/^https:\/\//.test(args.previous) && /^[a-z]+:/i.test(args.previous)) throw new Error('--previous must be an https address or a file');
  return args;
}

/** The list published last time (https or a file), or null when missing or damaged (then a new list starts). */
export async function loadPrevious(source, { fetchFn = globalThis.fetch, log = console.log } = {}) {
  if (!source) return null;
  try {
    let file;
    if (/^https:\/\//.test(source)) {
      const res = await fetchFn(source, { signal: AbortSignal.timeout(20_000) });
      if (res.status === 404) {
        log('No list was published yet: starting a new one.');
        return null;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      file = await res.json();
    } else {
      file = JSON.parse(readFileSync(source, 'utf8'));
    }
    const problems = validateGrades(file);
    if (problems.length) throw new Error(`damaged: ${problems[0]}`);
    return file;
  } catch (e) {
    log(`WARNING: could not use the earlier list (${String(e.message).slice(0, 160)}): starting from the repo's list.`);
    return null;
  }
}

/** A fetch that reads this site's files from disk (the report card's site files: token list, audit, ...). */
export function siteFileFetch(siteDir) {
  const base = pathToFileURL(`${siteDir}/`).href;
  return {
    base,
    fetchFn: async (href) => {
      if (!href.startsWith(base)) return { ok: false, status: 404, json: async () => null };
      try {
        const body = readFileSync(fileURLToPath(href), 'utf8');
        return { ok: true, status: 200, json: async () => JSON.parse(body) };
      } catch {
        return { ok: false, status: 404, json: async () => null };
      }
    },
  };
}

// Every node request gets this long before it is given up (a node that never answers must not hold the run).
export const REQUEST_MS = 20_000;
// One token's card gets at most this long (and never past the run's --budget), so one slow token can't eat the run.
export const CARD_MS = 90_000;

export class TimeUp extends Error {}

/**
 * fetchFn with a time limit on every request: it stops after `ms`, or when `stop` (an AbortSignal) fires,
 * whichever comes first, and so does reading the answer's body. It gives up even when the wrapped fetch
 * ignores the signal, so a request that never answers can never hold the run.
 */
export function timedFetch(fetchFn, { ms = REQUEST_MS, stop = null } = {}) {
  return async (href, init = {}) => {
    // Our own timer, not AbortSignal.timeout: that one does not keep Node running, so a request that never
    // answers would end the process with nothing written instead of failing in time.
    const clock = new AbortController();
    const timer = setTimeout(() => clock.abort(), ms);
    stop?.addEventListener('abort', () => clearTimeout(timer), { once: true });
    const signal = AbortSignal.any([clock.signal, init.signal, stop].filter(Boolean));
    const host = (() => { try { return new URL(href).host; } catch { return String(href).slice(0, 60); } })();
    const giveUp = () => (stop?.aborted ? new TimeUp('time is up for this token') : new Error(`no answer from ${host} within ${Math.round(ms / 1000)} seconds`));
    const race = (promise) => new Promise((resolve, reject) => {
      if (signal.aborted) return reject(giveUp());
      const onAbort = () => reject(giveUp());
      signal.addEventListener('abort', onAbort, { once: true });
      promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
    });
    const done = (promise) => promise.finally(() => clearTimeout(timer));
    let res;
    try {
      res = await race(Promise.resolve().then(() => fetchFn(href, { ...init, signal })));
    } catch (e) {
      clearTimeout(timer);
      throw e;
    }
    if (!res || typeof res !== 'object') {
      clearTimeout(timer);
      return res;
    }
    // A plain copy: a real Response's getters refuse to run on any other object.
    const wrapped = { ok: res.ok, status: res.status, statusText: res.statusText, headers: res.headers, url: res.url };
    for (const name of ['json', 'text', 'arrayBuffer']) {
      if (typeof res[name] === 'function') wrapped[name] = () => done(race(Promise.resolve().then(() => res[name]())));
    }
    return wrapped;
  };
}

/** Runs one token's card on one node, giving up with TimeUp at `until` (ms on the real clock). */
async function cardWithin(card, args, { until, fetchFn, requestMs }) {
  const stop = new AbortController();
  const wait = Math.max(0, until - Date.now());
  let timer;
  const time = new Promise((_, reject) => {
    timer = setTimeout(() => {
      stop.abort();
      reject(new TimeUp('time is up for this token'));
    }, wait);
  });
  try {
    return await Promise.race([card({ ...args, fetchFn: timedFetch(fetchFn, { ms: requestMs, stop: stop.signal }) }), time]);
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

// No token can be graded in this little time. A timer may also fire a millisecond before the clock reaches the
// deadline: without this, the next token would get that millisecond and be marked as failed.
const LAST_CALL_MS = 50;

/**
 * Grades up to `max` tokens from `file`, stopping when `deadline` (ms, on `now`'s clock) passes, even in the
 * middle of a token's card. Every token is tried on the nodes in order; every node request has `requestMs`.
 * Returns a Map address -> entry (a grade, or a failure that keeps the earlier grade). Every skip is logged.
 */
export async function gradeBatch(file, { max, deadline, nodes = NODES, files = {}, notes = [], fetchFn = globalThis.fetch, now = Date.now, log = console.log, card = reportCard, requestMs = REQUEST_MS, cardMs = CARD_MS }) {
  const results = new Map();
  const byAddress = new Map(file.tokens.map((t) => [t.address, t]));
  const nameOf = (address) => (byAddress.get(address)?.symbol ? `${byAddress.get(address).symbol} (${address})` : address);
  const batch = pickBatch(file, max);
  for (const [i, address] of batch.entries()) {
    if (deadline - now() < LAST_CALL_MS) {
      log(`Time is up for this run: ${batch.length - i} token(s) wait for the next one (next: ${nameOf(address)}).`);
      break;
    }
    // The run's deadline is on `now`'s clock; the timers run on the real clock.
    const until = Date.now() + Math.min(cardMs, Math.max(0, deadline - now()));
    let lastError = null;
    for (const url of nodes) {
      try {
        const c = await cardWithin(card, { url, token: address, network: 'mainnet', files, notes, limits: RUN_LIMITS }, { until, fetchFn, requestMs });
        results.set(address, entryFromCard(c, now()));
        log(`${byAddress.get(address)?.symbol ?? address}: ${c.grade.letter} (${c.grade.score})`);
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        if (e instanceof TimeUp) {
          log(`Skipped ${nameOf(address)}: time ran out while reading it from ${url}.`);
          break;
        }
        log(`${url} did not grade ${nameOf(address)}: ${String(e.message).slice(0, 160)}`);
      }
    }
    if (lastError) {
      // A failure (even running out of time) moves the token behind the others, so it never blocks every run.
      results.set(address, failedEntry(lastError, now(), byAddress.get(address)));
      if (!(lastError instanceof TimeUp)) log(`${address}: could not be graded (${String(lastError.message).slice(0, 120)})`);
    }
  }
  return results;
}

export async function main(argv, { fetchFn = globalThis.fetch, log = console.log, now = Date.now, card = reportCard } = {}) {
  const args = parseArgs(argv);
  const index = JSON.parse(readFileSync(join(args.memory, 'contract-index.json'), 'utf8'));
  if (index.standard !== 'koinos-contract-index/1' || !isMainnetChainId(index.chainId)) throw new Error('the chain memory is not Koinos mainnet\'s');
  const tokens = tokensFromMemory(index);
  const stamp = { chainId: index.chainId, scannedTo: index.scannedTo, now: now() };
  const previous = (await loadPrevious(args.previous, { fetchFn, log }))
    ?? (await loadPrevious(args.out, { fetchFn, log }));
  const start = mergeGrades(previous, tokens, new Map(), stamp);
  let results = new Map();
  if (args.grade > 0) {
    const site = siteFileFetch(args.site);
    const { files, notes } = await loadSiteFiles(site.base, { fetchFn: site.fetchFn });
    results = await gradeBatch(start, {
      max: args.grade, deadline: now() + args.budget * 1000, nodes: args.node ? [args.node] : NODES, files, notes, fetchFn, now, log, card,
    });
  }
  const file = previous || results.size ? mergeGrades(start, tokens, results, { ...stamp, now: now() }) : emptyGrades(tokens, stamp);
  const problems = validateGrades(file);
  if (problems.length) throw new Error(`refusing to write a damaged list: ${problems[0]}`);
  writeFileSync(`${args.out}.part`, format(file));
  renameSync(`${args.out}.part`, args.out);
  const graded = file.tokens.filter((t) => t.letter).length;
  log(`Wrote ${args.out}: ${file.tokens.length} tokens, ${graded} graded (${results.size} checked this run).`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  // Exit as soon as the list is written: a request a node never answered must not keep the step open.
  main(process.argv.slice(2)).then(() => process.exit(0), (e) => {
    console.error(`token-grades: ${e.message}`);
    process.exit(1);
  });
}
