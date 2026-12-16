// Grades the next few tokens and writes site/token-grades/grades.json (roadmap item 64). READ ONLY.
//
//   npm run token-grades                                   (repo copy: lists every token, grades none)
//   npm run token-grades -- --grade 20 --previous https://koinos-tools.pages.dev/token-grades/grades.json
//        [--memory site/lib/chain-memory/mainnet] [--out site/token-grades/grades.json] [--budget 300] [--node <url>]
//
// The Pages build runs it every hour after the chain memory refresh: it starts from the list the site
// published last time, grades the tokens whose grade is oldest (never-graded first) with the token report
// card, and stops at --grade tokens or --budget seconds, whichever comes first. So the public nodes see a
// few calm reads per run, and every token is graded again every few hours. Nothing is signed or sent.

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

/**
 * Grades up to `max` tokens from `file`, stopping when `deadline` (ms) passes. Every token is tried on the
 * nodes in order. Returns a Map address -> entry (a grade, or a failure that keeps the earlier grade).
 */
export async function gradeBatch(file, { max, deadline, nodes = NODES, files = {}, notes = [], fetchFn = globalThis.fetch, now = Date.now, log = console.log, card = reportCard, onResult = () => {} }) {
  const results = new Map();
  // One card can take minutes on a slow node. It may not run past the deadline: the PC runner stops the step a few
  // minutes later and, before this, every grade of the run was lost with it (2026-12-16: 5 tokens graded, none saved).
  const inTime = (work) => {
    let timer;
    const left = Math.max(0, deadline - now());
    return Promise.race([work, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('time is up for this run')), left); })])
      .finally(() => clearTimeout(timer));
  };
  const byAddress = new Map(file.tokens.map((t) => [t.address, t]));
  for (const address of pickBatch(file, max)) {
    if (now() >= deadline) {
      log('Time is up for this run: the rest wait for the next one.');
      break;
    }
    let lastError = null;
    for (const url of nodes) {
      try {
        const c = await inTime(card({ url, token: address, network: 'mainnet', files, notes, fetchFn, limits: RUN_LIMITS }));
        results.set(address, entryFromCard(c, now()));
        onResult(results);
        log(`${byAddress.get(address)?.symbol ?? address}: ${c.grade.letter} (${c.grade.score})`);
        lastError = null;
        break;
      } catch (e) {
        lastError = e;
        if (now() >= deadline) break;
      }
    }
    if (lastError && now() >= deadline) {
      log('Time is up for this run: the rest wait for the next one.');
      break;
    }
    if (lastError) {
      results.set(address, failedEntry(lastError, now(), byAddress.get(address)));
      log(`${address}: could not be graded (${String(lastError.message).slice(0, 120)})`);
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
  // Saved after every grade, so a run that is stopped keeps what it did.
  const save = (done) => {
    const file = previous || done.size ? mergeGrades(start, tokens, done, { ...stamp, now: now() }) : emptyGrades(tokens, stamp);
    const problems = validateGrades(file);
    if (problems.length) throw new Error(`refusing to write a damaged list: ${problems[0]}`);
    writeFileSync(`${args.out}.part`, format(file));
    renameSync(`${args.out}.part`, args.out);
    return file;
  };
  if (args.grade > 0) {
    const site = siteFileFetch(args.site);
    const { files, notes } = await loadSiteFiles(site.base, { fetchFn: site.fetchFn });
    results = await gradeBatch(start, {
      max: args.grade, deadline: now() + args.budget * 1000, nodes: args.node ? [args.node] : NODES, files, notes, fetchFn, now, log, card, onResult: save,
    });
  }
  const file = save(results);
  const graded = file.tokens.filter((t) => t.letter).length;
  log(`Wrote ${args.out}: ${file.tokens.length} tokens, ${graded} graded (${results.size} checked this run).`);
  return file;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`token-grades: ${e.message}`);
    process.exit(1);
  });
}
