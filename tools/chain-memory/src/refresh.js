// Keeps the chain memory fresh: reads the blocks made since the memory was last brought up to date, from
// a public Koinos node, and adds every new upload and new contract. Only irreversible blocks are read, so
// a block that is later dropped never gets in.
//
// READ ONLY, enforced: every request goes through readOnlyRpc() from the contract scanner, which refuses
// any method that is not a read. Nothing is signed or sent, and no key is used.
//
// A job on the owner's computer runs it before each site update, after `npm run build:site`, starting from the copy the site
// published last time (or the repo's copy when that one is missing or older), and publishes the result
// in site/lib/chain-memory/mainnet/. The repo's own copy is only the starting point.
//
//   npm run chain-memory:refresh -- --out site/lib/chain-memory/mainnet --previous https://.../lib/chain-memory/mainnet/
//   options: --node <url> (default https://api.koinos.io), --base <folder>, --max-blocks 100000

import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeSha256, isBlockTime, readOnlyRpc, tokenInfo, uploadsIn } from '../../token-list/src/chain-scan.js';
import { MAINNET_CHAIN_ID } from '../../token-list/src/token-list.js';
import { DATA_DIR } from './memory.js';
import { KOINOS_ADDRESS, hasFingerprint, parseUploads } from './summary.js';

export const DEFAULT_NODE = 'https://api.koinos.io';
export const MAX_FILE_BYTES = 64 * 1024 * 1024;

/** Problems with a memory (empty = fine). `base`, when given, must be fully inside it. */
export function checkMemory(memory, { chainId = MAINNET_CHAIN_ID, base = null } = {}) {
  const problems = [];
  const index = memory?.index;
  if (index?.standard !== 'koinos-contract-index/1') problems.push('not a koinos-contract-index/1 file');
  if (index?.chainId !== chainId) problems.push('from another chain');
  if (!Array.isArray(index?.contracts)) return [...problems, 'no contracts list'];
  if (!Number.isInteger(index.scannedTo) || index.scannedTo < 1) problems.push('no scannedTo block');
  const seen = new Set();
  for (const c of index.contracts) {
    if (!KOINOS_ADDRESS.test(String(c?.address ?? '')) || seen.has(c.address)) { problems.push(`bad or repeated address ${String(c?.address).slice(0, 40)}`); break; }
    seen.add(c.address);
  }
  if (!Array.isArray(memory.uploads) || memory.uploads.some((u) => !seen.has(u?.contract) || !(u.height <= index.scannedTo))) problems.push('uploads do not match the contracts');
  else if (memory.uploads.some((u) => u.payer !== undefined && !KOINOS_ADDRESS.test(String(u.payer)))) problems.push('an upload names a payer that is not an address');
  else if (memory.uploads.some((u) => u.time !== undefined && !isBlockTime(u.time))) problems.push('an upload has a time that is not a block time');
  if (base) {
    if (index.scannedTo < base.index.scannedTo) problems.push('older than the starting copy');
    if (base.index.contracts.some((c) => !seen.has(c.address))) problems.push('misses contracts the starting copy has');
  }
  return problems;
}

export function readMemoryDir(dir) {
  const index = JSON.parse(readFileSync(join(dir, 'contract-index.json'), 'utf8'));
  const uploads = parseUploads(readFileSync(join(dir, 'uploads.jsonl'), 'utf8'));
  const progress = JSON.parse(readFileSync(join(dir, 'scan-progress.json'), 'utf8'));
  return { index, uploads, progress };
}

async function fetchText(url, fetchFn) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  const text = await res.text();
  if (text.length > MAX_FILE_BYTES) throw new Error(`${url}: too big`);
  return text;
}

/** The copy the site published last time, or null when it is missing or not usable. */
export async function readPublished(baseUrl, { fetchFn = globalThis.fetch, base, log = console.log } = {}) {
  try {
    const at = (name) => new URL(name, baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`).href;
    const memory = {
      index: JSON.parse(await fetchText(at('contract-index.json'), fetchFn)),
      uploads: parseUploads(await fetchText(at('uploads.jsonl'), fetchFn)),
      progress: JSON.parse(await fetchText(at('scan-progress.json'), fetchFn)),
    };
    const problems = checkMemory(memory, { base });
    if (problems.length) {
      log(`The published copy is not used: ${problems.join('; ')}.`);
      return null;
    }
    return memory;
  } catch (e) {
    log(`No published copy to start from (${e.message.slice(0, 200)}).`);
    return null;
  }
}

/**
 * Adds the blocks after memory.index.scannedTo, up to the last irreversible block (at most maxBlocks of
 * them per run). Returns { memory, added, newContracts, upgraded, changed }.
 */
export async function refresh(memory, { call, maxBlocks = 100_000, batch = 100, parallel = 4, now = () => Date.now(), log = console.log, pause = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  const chainId = (await call('chain.get_chain_id', {})).chain_id;
  if (chainId !== memory.index.chainId) throw new Error(`the node is on chain ${chainId}, but the memory is from ${memory.index.chainId}`);
  const info = await call('chain.get_head_info', {});
  const headId = info?.head_topology?.id;
  const lib = Number(info?.last_irreversible_block ?? 0);
  const from = memory.index.scannedTo + 1;
  const target = Math.min(lib, memory.index.scannedTo + maxBlocks);
  if (!headId || !Number.isInteger(lib) || target < from) {
    log(`Nothing new: the memory is at block ${memory.index.scannedTo}, the last irreversible block is ${lib}.`);
    return { memory, added: 0, newContracts: 0, upgraded: 0, changed: false };
  }
  log(`Reading blocks ${from} to ${target}...`);
  const found = [];
  let targetId = null;
  for (let next = from; next <= target;) {
    const starts = [];
    for (let i = 0, h = next; i < parallel && h <= target; i += 1, h += batch) starts.push(h);
    const answers = await Promise.all(starts.map(async (start) => {
      const count = Math.min(batch, target - start + 1);
      for (let attempt = 1; ; attempt += 1) {
        try {
          const result = await call('block_store.get_blocks_by_height', {
            head_block_id: headId, ancestor_start_height: String(start), num_blocks: count, return_block: true, return_receipt: false,
          });
          const items = result.block_items ?? [];
          if (items.length !== count) throw new Error(`asked for ${count} blocks from ${start}, got ${items.length}`);
          items.forEach((item, i) => {
            if (Number(item?.block_height ?? item?.block?.header?.height) !== start + i) throw new Error(`block ${start + i} came back out of order`);
          });
          return result;
        } catch (e) {
          if (attempt >= 4) throw e;
          await pause(1000 * attempt);
        }
      }
    }));
    for (const a of answers) found.push(...uploadsIn(a));
    const last = answers.at(-1).block_items.at(-1);
    if (Number(last.block_height ?? last.block?.header?.height) === target) targetId = last.block_id ?? last.block?.id ?? null;
    next = starts.at(-1) + batch;
  }

  const known = new Set(memory.uploads.map((u) => `${u.contract} ${u.tx}`));
  const fresh = found.filter((u) => !known.has(`${u.contract} ${u.tx}`) && known.add(`${u.contract} ${u.tx}`));
  const contracts = memory.index.contracts.map((c) => ({ ...c }));
  const readFingerprint = async (address, tries = 4) => {
    for (let attempt = 1; ; attempt += 1) {
      let why = 'the node sent none';
      try {
        const sha = await codeSha256(call, address);
        if (sha) return sha;
      } catch (e) {
        why = e.message.slice(0, 120);
      }
      if (attempt >= tries) {
        log(`  ${address}: could not read its code fingerprint (${why}), so it has none until the next refresh`);
        return null;
      }
      await pause(1000 * attempt);
    }
  };
  // Fingerprints an earlier refresh could not read: asked for again, so a busy node leaves no hole for good.
  for (const row of contracts.filter((c) => !hasFingerprint(c)).slice(0, 100)) row.codeSha256 = await readFingerprint(row.address, 1);
  const byAddress = new Map(contracts.map((c) => [c.address, c]));
  let newContracts = 0;
  let upgraded = 0;
  for (const address of [...new Set(fresh.map((u) => u.contract))]) {
    const mine = fresh.filter((u) => u.contract === address);
    let row = byAddress.get(address);
    if (!row) {
      row = { address, firstUpload: { height: mine[0].height, tx: mine[0].tx }, uploads: 0, codeSha256: null, token: null };
      contracts.push(row);
      byAddress.set(address, row);
      newContracts += 1;
    } else {
      upgraded += 1;
    }
    row.uploads += mine.length;
    // This contract just got new code: keeping the old fingerprint would name the wrong code, so a lost read leaves none.
    row.codeSha256 = await readFingerprint(address);
    row.token = (await tokenInfo(call, address)) ?? row.token ?? null;
  }
  const index = {
    ...memory.index, scannedTo: target, headId: targetId ?? memory.index.headId,
    generatedAt: new Date(now()).toISOString(), contracts,
  };
  const uploads = [...memory.uploads, ...fresh].sort((a, b) => a.height - b.height);
  const progress = {
    chainId, headId: index.headId, target, next: target + 1, blocksDone: true,
    startedAt: memory.progress?.startedAt ?? null, refreshedAt: index.generatedAt,
  };
  log(`Done: up to block ${target}; ${fresh.length} new uploads (${newContracts} new contracts, ${upgraded} upgrades).`);
  return { memory: { index, uploads, progress }, added: fresh.length, newContracts, upgraded, changed: true };
}

/**
 * Fills in who paid for uploads the memory does not know the payer of yet (the first scan did not save it),
 * at most `max` per run, from the transactions themselves. Returns { memory, filled }.
 */
export async function fillPayers(memory, { call, max = 1500, batch = 50, log = console.log } = {}) {
  const missing = memory.uploads.filter((u) => !u.payer && /^0x[0-9a-f]{68}$/.test(String(u.tx))).slice(0, max);
  if (!missing.length) return { memory, filled: 0 };
  log(`Reading who paid for ${missing.length} older uploads...`);
  const payers = new Map();
  for (let i = 0; i < missing.length; i += batch) {
    const ids = [...new Set(missing.slice(i, i + batch).map((u) => u.tx))];
    let result;
    try {
      result = await call('transaction_store.get_transactions_by_id', { transaction_ids: ids });
    } catch (e) {
      log(`  stopped early: ${e.message.slice(0, 160)} (the next run carries on)`);
      break;
    }
    for (const item of result?.transactions ?? []) {
      const tx = item?.transaction;
      const payer = tx?.header?.payer;
      // Only a transaction we asked for, that really uploads one of the contracts it is listed for.
      if (!ids.includes(tx?.id) || typeof payer !== 'string' || !KOINOS_ADDRESS.test(payer)) continue;
      const uploaded = new Set((tx.operations ?? []).map((op) => op?.upload_contract?.contract_id).filter(Boolean));
      payers.set(tx.id, { payer, uploaded });
    }
  }
  let filled = 0;
  const uploads = memory.uploads.map((u) => {
    const p = !u.payer && payers.get(u.tx);
    if (!p || !p.uploaded.has(u.contract)) return u;
    filled += 1;
    return { ...u, payer: p.payer };
  });
  log(`Found who paid for ${filled} uploads.`);
  return { memory: { ...memory, uploads }, filled };
}

/** Writes the three files (each to a temporary name first, so a stop never leaves half a file). */
export function writeMemoryDir(dir, { index, uploads, progress }) {
  mkdirSync(dir, { recursive: true });
  const files = {
    'contract-index.json': `${JSON.stringify(index, null, 1)}\n`,
    'uploads.jsonl': uploads.map((u) => JSON.stringify({ contract: u.contract, height: u.height, tx: u.tx, ...(u.payer ? { payer: u.payer } : {}), ...(u.time ? { time: u.time } : {}) })).join('\n') + '\n',
    'scan-progress.json': `${JSON.stringify(progress, null, 2)}\n`,
  };
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, `${name}.part`), text);
  for (const name of Object.keys(files)) renameSync(join(dir, `${name}.part`), join(dir, name));
}

export function parseArgs(argv) {
  const args = { node: DEFAULT_NODE, base: DATA_DIR, previous: null, out: null, maxBlocks: 100_000 };
  for (let i = 0; i < argv.length; i += 2) {
    const [flag, value] = [argv[i], argv[i + 1]];
    if (value === undefined) throw new Error(`${flag} needs a value`);
    if (flag === '--node') args.node = value;
    else if (flag === '--base') args.base = value;
    else if (flag === '--previous') args.previous = value;
    else if (flag === '--out') args.out = value;
    else if (flag === '--max-blocks') args.maxBlocks = Number(value);
    else throw new Error(`unknown option ${flag}`);
  }
  for (const url of [args.node, args.previous].filter(Boolean)) {
    if (!/^https?:\/\/[^\s]+$/.test(url)) throw new Error(`${url} must be a web address`);
  }
  if (!args.out) throw new Error('--out <folder> is needed');
  if (!Number.isInteger(args.maxBlocks) || args.maxBlocks < 1 || args.maxBlocks > 2_000_000) throw new Error('--max-blocks must be 1 to 2000000');
  return args;
}

export async function main(argv, { fetchFn = globalThis.fetch, log = console.log } = {}) {
  const args = parseArgs(argv);
  const base = readMemoryDir(args.base);
  const baseProblems = checkMemory(base);
  if (baseProblems.length) throw new Error(`the starting copy in ${args.base} is damaged: ${baseProblems.join('; ')}`);
  const published = args.previous ? await readPublished(args.previous, { fetchFn, base, log }) : null;
  // The published copy may know more payers even with no new blocks: use it unless it is behind.
  const start = published && published.index.scannedTo >= base.index.scannedTo ? published : base;
  log(`Starting from block ${start.index.scannedTo} (${start === base ? 'the repo copy' : 'the copy the site published'}).`);
  const call = readOnlyRpc(args.node, { fetchFn });
  const result = await refresh(start, { call, maxBlocks: args.maxBlocks, log });
  const payers = await fillPayers(result.memory, { call, log });
  result.memory = payers.memory;
  result.payersFilled = payers.filled;
  const problems = checkMemory(result.memory, { base });
  if (problems.length) throw new Error(`refusing to write a damaged memory: ${problems.join('; ')}`);
  writeMemoryDir(args.out, result.memory);
  return result;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => {
    console.error(`chain-memory:refresh failed: ${e.message}`);
    process.exit(1);
  });
}
