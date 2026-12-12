// Token holders from the command line, saved to files you can use anywhere:
//   npm run token-holders -- <token address> [--node https://api.koinos.io] [--minutes 10] [--out <folder>] [--fresh]
//   npm run token-holders -- <token address> --at-block <height> [...]   who held it at the end of that past block
// Reads the token's history (newest first) for up to --minutes, then the balance of every account
// found, and writes <folder>/<token>.json (standard koinos-token-holders/1). Progress is saved in
// <folder>/<token>.progress.json, so running the same line again carries on further back and picks
// up anything new. Stop any time with Ctrl+C: what was read is kept. READ ONLY: nothing is signed or sent.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { normalizeNodeUrl } from '../../health-board/src/health.js';
import { checkAgainstNow, checkSnapshotProgress, lastEntryAtBlock, newSnapshot, replay, snapshotCsv, snapshotDone, snapshotFile } from './snapshot.js';
import {
  checkProgress, historyLength, concentrationWords, entriesRead, formatAmount, formatShare, isAddress, newProgress, oldestReadTime, readChainId, readMore, readToken, summarize, toFile,
} from './holders.js';

export const DEFAULT_OUT = fileURLToPath(new URL('../holders-data/', import.meta.url));
export const DEFAULT_NODE = 'https://api.koinos.io';

const USAGE = 'Usage: npm run token-holders -- <token address> [--at-block <height>] [--node <url>] [--minutes 10] [--out <folder>] [--fresh]';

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

// Holder snapshot at a past block (item 88): replays the token's history up to the block. Writes
// <folder>/<token>-at-<block>.json and .csv; progress is kept in <folder>/<token>-at-<block>.progress.json.
export async function runSnapshot({ token, block, node = DEFAULT_NODE, minutes = 60, out = DEFAULT_OUT, fresh = false, log = console.log, signal, fetchFn } = {}) {
  if (!isAddress(token)) throw new Error(`"${token ?? ''}" is not a Koinos address. ${USAGE}`);
  if (!(Number.isSafeInteger(block) && block > 0)) throw new Error('--at-block must be a block height (a whole number above 0)');
  const url = normalizeNodeUrl(node);
  if (!(minutes > 0 && minutes <= 24 * 60)) throw new Error('--minutes must be between 0 and 1440');
  const options = fetchFn ? { fetchFn } : {};
  mkdirSync(out, { recursive: true });
  const name = `${token}-at-${block}`;
  const progressFile = join(out, `${name}.progress.json`);
  const chainId = await readChainId(url, options);
  const info = await readToken(url, token, options);
  const length = await historyLength(url, token, options);
  let p;
  if (!fresh && existsSync(progressFile)) {
    p = checkSnapshotProgress(JSON.parse(readFileSync(progressFile, 'utf8')), token, block);
    if (p.chainId && p.chainId !== chainId) throw new Error('the saved progress is from another chain: use --fresh to start again');
    log(`Carrying on: ${p.next.toLocaleString('en-US')} of ${(p.lastSeq + 1).toLocaleString('en-US')} history entries replayed before.`);
  } else {
    log(`Finding block ${block.toLocaleString('en-US')} in ${info.symbol ?? 'the token'}'s history (${length.toLocaleString('en-US')} entries)...`);
    p = newSnapshot(token, block, await lastEntryAtBlock(url, token, block, length, options), chainId);
  }
  const save = () => writeAtomic(progressFile, JSON.stringify(p));
  let lastLog = 0;
  await replay(url, p, {
    until: Date.now() + minutes * 60_000,
    signal,
    options,
    onProgress: () => {
      save();
      if (Date.now() - lastLog > 5000) {
        lastLog = Date.now();
        log(`  replayed ${p.next.toLocaleString('en-US')} of ${(p.lastSeq + 1).toLocaleString('en-US')} entries, ${Object.keys(p.balances).length.toLocaleString('en-US')} holders so far`);
      }
    },
  });
  save();
  if (!snapshotDone(p)) {
    log(`Stopped after ${p.next.toLocaleString('en-US')} of ${(p.lastSeq + 1).toLocaleString('en-US')} entries. Run the same line again to carry on.`);
    return { done: false, progress: p };
  }
  // Nothing happened after the block: the replay must match balance_of now, or this token moves coins without events.
  const checked = p.lastSeq === length - 1 ? await checkAgainstNow(url, p, { options }) : null;
  const file = snapshotFile(p, info, { chainId, node: url, checked });
  const outFile = join(out, `${name}.json`);
  writeAtomic(outFile, `${JSON.stringify(file, null, 2)}\n`);
  writeAtomic(join(out, `${name}.csv`), snapshotCsv(file));
  log('');
  log(`At block ${block.toLocaleString('en-US')}: ${file.holderCount.toLocaleString('en-US')} holders, ${formatAmount(file.heldTotal, info.decimals)} ${info.symbol ?? ''} in all.`);
  if (checked?.mismatches.length) log(`WARNING: ${checked.mismatches.length} of the largest ${checked.accounts} balances do not match the token now. Do not use this snapshot.`);
  else if (checked) log(`Checked: the largest ${checked.accounts} balances match the token now.`);
  log(`Saved: ${outFile} (and .csv)`);
  return { done: true, file, outFile };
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
        'at-block': { type: 'string' },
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
  const common = { token: args.positionals[0], node: args.values.node, minutes: Number(args.values.minutes), out: args.values.out, fresh: args.values.fresh, signal: controller.signal };
  (args.values['at-block'] !== undefined ? runSnapshot({ ...common, block: Number(args.values['at-block']) }) : run(common))
    .catch((e) => {
      console.error(`Could not read the holders: ${e.message}`);
      process.exit(1);
    });
}
