// Token holders from the command line, saved to files you can use anywhere:
//   npm run token-holders -- <token address> [--node https://api.koinos.io] [--minutes 10] [--out <folder>] [--fresh]
// Reads the token's history (newest first) for up to --minutes, then the balance of every account
// found, and writes <folder>/<token>.json (standard koinos-token-holders/1). Progress is saved in
// <folder>/<token>.progress.json, so running the same line again carries on further back and picks
// up anything new. Stop any time with Ctrl+C: what was read is kept. READ ONLY: nothing is signed or sent.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { normalizeNodeUrl } from '../../health-board/src/health.js';
import {
  checkProgress, concentrationWords, entriesRead, formatAmount, formatShare, isAddress, newProgress, oldestReadTime, readChainId, readMore, readToken, summarize, toFile,
} from './holders.js';

export const DEFAULT_OUT = fileURLToPath(new URL('../holders-data/', import.meta.url));
export const DEFAULT_NODE = 'https://api.koinos.io';

const USAGE = 'Usage: npm run token-holders -- <token address> [--node <url>] [--minutes 10] [--out <folder>] [--fresh]';

// Writes a file in one piece (a half-written progress file would lose the reading so far).
function writeAtomic(path, text) {
  writeFileSync(`${path}.tmp`, text);
  renameSync(`${path}.tmp`, path);
}

export async function run({ token, node = DEFAULT_NODE, minutes = 10, out = DEFAULT_OUT, fresh = false, log = console.log, signal, fetchFn } = {}) {
  if (!isAddress(token)) throw new Error(`"${token ?? ''}" is not a Koinos address. ${USAGE}`);
  const url = normalizeNodeUrl(node);
  if (!(minutes > 0 && minutes <= 24 * 60)) throw new Error('--minutes must be between 0 and 1440');
  const options = fetchFn ? { fetchFn } : {};
  mkdirSync(out, { recursive: true });
  const progressFile = join(out, `${token}.progress.json`);
  const outFile = join(out, `${token}.json`);

  const chainId = await readChainId(url, options);
  let progress = newProgress(token, chainId);
  if (!fresh && existsSync(progressFile)) {
    progress = checkProgress(JSON.parse(readFileSync(progressFile, 'utf8')), token);
    if (progress.chainId && progress.chainId !== chainId) throw new Error('the saved progress is from another chain: use --fresh to start again');
    log(`Carrying on from the saved progress (${entriesRead(progress).toLocaleString('en-US')} history entries read before).`);
  }
  const info = await readToken(url, token, options);
  log(`${info.symbol ?? '?'} (${info.name ?? 'no name'}): total supply ${formatAmount(info.totalSupply, info.decimals)}`);

  const save = () => writeAtomic(progressFile, JSON.stringify(progress));
  let lastLog = 0;
  const result = await readMore(url, progress, {
    until: Date.now() + minutes * 60_000,
    signal,
    options,
    onProgress: (p) => {
      save();
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        log(`  read ${entriesRead(p).toLocaleString('en-US')} of ${(p.top ?? 0).toLocaleString('en-US')} history entries, ${Object.keys(p.balances).length.toLocaleString('en-US')} holders so far`);
      }
    },
  });
  save();
  const summary = summarize(progress, info);
  let since = null;
  if (!summary.complete) since = await oldestReadTime(url, progress, options).catch(() => null);
  const file = toFile(summary, { chainId, node: url, activeSince: since ? new Date(since).toISOString() : null });
  writeAtomic(outFile, `${JSON.stringify(file, null, 2)}\n`);

  log('');
  log(`${summary.holderCount.toLocaleString('en-US')} holders found, holding ${formatShare(summary.heldShare)} of the supply.`);
  log(`Largest holder: ${formatShare(summary.concentration.top1)}. Largest 10: ${formatShare(summary.concentration.top10)}. Largest 100: ${formatShare(summary.concentration.top100)}.`);
  log(concentrationWords(summary));
  if (summary.complete) log('The whole history was read: this is every holder.');
  else {
    log(`Read ${summary.historyRead.toLocaleString('en-US')} of ${summary.historyTotal.toLocaleString('en-US')} history entries${since ? ` (accounts active since ${new Date(since).toISOString().slice(0, 10)})` : ''}.`);
    log('Run the same line again to read further back.');
  }
  if (progress.failed.length) log(`${progress.failed.length} balances could not be read; they are tried again next run.`);
  log(`Saved: ${outFile}`);
  return { summary, file, outFile, result };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        node: { type: 'string', default: DEFAULT_NODE },
        minutes: { type: 'string', default: '10' },
        out: { type: 'string', default: DEFAULT_OUT },
        fresh: { type: 'boolean', default: false },
      },
    });
  } catch (e) {
    console.error(`${e.message}\n${USAGE}`);
    process.exit(2);
  }
  const controller = new AbortController();
  process.on('SIGINT', () => {
    console.log('\nStopping: saving what was read so far...');
    controller.abort();
  });
  run({ token: args.positionals[0], node: args.values.node, minutes: Number(args.values.minutes), out: args.values.out, fresh: args.values.fresh, signal: controller.signal })
    .catch((e) => {
      console.error(`Could not read the holders: ${e.message}`);
      process.exit(1);
    });
}
