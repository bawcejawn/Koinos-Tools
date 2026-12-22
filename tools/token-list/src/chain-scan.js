// Whole-chain contract scan: walks every block of a Koinos node, finds every contract ever uploaded,
// then reads each one's code fingerprint and, when it answers like a token, its symbol, name and
// decimals. The result is a contract index (contract-index.json) that the token list, source
// verification and upgrade transparency can all use.
//
// READ ONLY, enforced: every request goes through readOnlyRpc(), which refuses any method that is
// not on a short list of read methods. Nothing is signed or sent, and no key is used.
// RESUMABLE: progress is saved after every batch, so stopping (Ctrl+C) and starting again carries on.
//
//   npm run contract-scan -- --node http://127.0.0.1:8080
//   options: --out <folder> (default tools/token-list/scan-data), --batch 100, --parallel 8, --to <height>

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { utils } from 'koilib';
import { normalizeCodeHash } from '../../source-verification/src/verify.js';
import { ENTRY_POINTS, KOINOS_ADDRESS, MAINNET_CHAIN_ID, decodeField1 } from './token-list.js';

export const INDEX_STANDARD = 'koinos-contract-index/1';
export const DEFAULT_OUT = fileURLToPath(new URL('../scan-data/', import.meta.url));

// The only methods this scanner may ever call. All of them only read.
export const READ_METHODS = Object.freeze([
  'chain.get_chain_id',
  'chain.get_head_info',
  'block_store.get_blocks_by_height',
  'chain.read_contract',
  'chain.invoke_system_call', // only with name get_contract_metadata (checked below)
  'transaction_store.get_transactions_by_id', // who paid for an upload (chain memory)
]);
const READ_SYSTEM_CALLS = Object.freeze(['get_contract_metadata']);

export function readOnlyRpc(url, { fetchFn = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  let id = 0;
  return async function call(method, params) {
    if (!READ_METHODS.includes(method)) throw new Error(`refused: ${method} is not a read-only method`);
    if (method === 'chain.invoke_system_call' && !READ_SYSTEM_CALLS.includes(params?.name)) {
      throw new Error(`refused: system call ${params?.name} is not on the read-only list`);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      id += 1;
      const res = await fetchFn(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`${method}: the node answered HTTP ${res.status}`);
      const body = await res.json();
      if (body?.error) throw new Error(`${method}: ${String(body.error.message ?? '')} ${String(body.error.data ?? '')}`.trim().slice(0, 300));
      if (!body || typeof body !== 'object' || !('result' in body)) throw new Error('the node sent an answer with no result'); // not "empty": a lost answer must never read as 0
      return body.result ?? {};
    } catch (e) {
      if (e?.name === 'AbortError') throw new Error(`${method}: no answer within ${timeoutMs / 1000} seconds`);
      throw e;
    } finally {
      clearTimeout(timer);
    }
  };
}

// Every upload_contract operation in a get_blocks_by_height answer.
// A believable Koinos block time in ms: after mainnet's launch (2022) and not far in the future.
export const isBlockTime = (t) => Number.isSafeInteger(t) && t > 1_640_000_000_000 && t < 4_102_444_800_000;

export function uploadsIn(result) {
  const found = [];
  for (const item of result?.block_items ?? []) {
    const height = Number(item?.block_height ?? item?.block?.header?.height ?? 0);
    const time = Number(item?.block?.header?.timestamp ?? 0); // block time in ms, when the node sends the header
    for (const tx of item?.block?.transactions ?? []) {
      for (const op of tx?.operations ?? []) {
        const contract = op?.upload_contract?.contract_id;
        if (typeof contract !== 'string' || !KOINOS_ADDRESS.test(contract)) continue;
        const payer = tx?.header?.payer;
        found.push({
          contract, height, tx: String(tx.id ?? ''),
          ...(typeof payer === 'string' && KOINOS_ADDRESS.test(payer) ? { payer } : {}),
          ...(isBlockTime(time) ? { time } : {}),
        });
      }
    }
  }
  return found;
}

// A contract's code fingerprint (sha256 hex), or null when the address has no contract.
export async function codeSha256(call, address) {
  const id = utils.decodeBase58(address);
  const args = utils.encodeBase64url(Uint8Array.from([0x0a, id.length, ...id])); // { contract_id: bytes } as protobuf
  const result = await call('chain.invoke_system_call', { name: 'get_contract_metadata', args });
  if (!result?.value) return null;
  const meta = utils.decodeBase64url(result.value); // get_contract_metadata_result { value: contract_metadata_object }
  const object = decodeBytesField1(meta);
  if (!object) return null;
  const hash = decodeBytesField1(object);
  if (!hash || hash.length === 0) return null;
  return normalizeCodeHash(utils.toHexString(hash));
}

// Field 1 of a protobuf message, as raw bytes (null when absent).
function decodeBytesField1(bytes) {
  let at = 0;
  const varint = () => {
    let value = 0;
    let shift = 0;
    for (;;) {
      if (at >= bytes.length || shift > 35) throw new Error('bad answer from the node');
      const b = bytes[at++];
      value += (b & 0x7f) * 2 ** shift;
      if (!(b & 0x80)) return value;
      shift += 7;
    }
  };
  while (at < bytes.length) {
    const tag = varint();
    const wire = tag & 7;
    if (wire === 2) {
      const len = varint();
      if (at + len > bytes.length) throw new Error('cut-off answer from the node');
      if (tag >>> 3 === 1) return bytes.subarray(at, at + len);
      at += len;
    } else if (wire === 0) varint();
    else if (wire === 1) at += 8;
    else if (wire === 5) at += 4;
    else throw new Error('unexpected data in the answer');
  }
  return null;
}

// Symbol, name and decimals when the contract answers like a token; otherwise null.
export async function tokenInfo(call, address) {
  const read = async (entry, type) => {
    const result = await call('chain.read_contract', { contract_id: address, entry_point: ENTRY_POINTS[entry], args: '' });
    return decodeField1(utils.decodeBase64url(result.result ?? ''), type);
  };
  try {
    const symbol = await read('symbol', 'string');
    if (!symbol) return null;
    const [name, decimals] = [await read('name', 'string'), await read('decimals', 'uint32')];
    return { symbol: symbol.slice(0, 64), name: name.slice(0, 128), decimals };
  } catch {
    return null; // not a token (or not this interface)
  }
}

function loadJson(path, fallback) {
  return existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fallback;
}

export async function scan({
  node, out = DEFAULT_OUT, batch = 100, parallel = 8, to, call = readOnlyRpc(node), log = console.log, now = () => Date.now(),
  expectChainId = MAINNET_CHAIN_ID,
} = {}) {
  mkdirSync(out, { recursive: true });
  const progressFile = join(out, 'progress.json');
  const uploadsFile = join(out, 'uploads.jsonl');
  const chainId = (await call('chain.get_chain_id', {})).chain_id;
  if (expectChainId && chainId !== expectChainId) throw new Error(`this node is on another chain (${chainId}); expected ${expectChainId}`);
  let progress = loadJson(progressFile, null);
  if (progress && progress.chainId !== chainId) throw new Error(`${progressFile} is from another chain: use another --out folder`);
  if (!progress) {
    const head = (await call('chain.get_head_info', {})).head_topology;
    const target = Math.min(Number(to ?? head.height), Number(head.height));
    progress = { chainId, headId: head.id, target, next: 1, blocksDone: false, startedAt: new Date(now()).toISOString() };
    writeFileSync(progressFile, JSON.stringify(progress, null, 2));
    if (existsSync(uploadsFile)) writeFileSync(uploadsFile, '');
  } else if (existsSync(uploadsFile)) {
    // A stop in the middle of a write can leave half a line at the end: drop it (its batch is read again).
    const text = readFileSync(uploadsFile, 'utf8');
    if (text && !text.endsWith('\n')) writeFileSync(uploadsFile, text.slice(0, text.lastIndexOf('\n') + 1));
  }
  log(`Scanning blocks ${progress.next} to ${progress.target} (saved in ${out})`);

  const started = now();
  const firstNext = progress.next;
  while (!progress.blocksDone && progress.next <= progress.target) {
    const starts = [];
    for (let i = 0, h = progress.next; i < parallel && h <= progress.target; i += 1, h += batch) starts.push(h);
    const answers = await Promise.all(starts.map(async (start) => {
      const count = Math.min(batch, progress.target - start + 1);
      for (let attempt = 1; ; attempt += 1) {
        try {
          const result = await call('block_store.get_blocks_by_height', {
            head_block_id: progress.headId, ancestor_start_height: String(start), num_blocks: count, return_block: true, return_receipt: false,
          });
          const got = (result.block_items ?? []).length;
          if (got !== count) throw new Error(`asked for ${count} blocks from ${start}, got ${got}`);
          return result;
        } catch (e) {
          if (attempt >= 5) throw e;
          await new Promise((r) => setTimeout(r, 1000 * attempt));
        }
      }
    }));
    // Save in block order, then move the bookmark: a stop between the two only repeats a batch.
    const found = answers.flatMap(uploadsIn);
    if (found.length) appendFileSync(uploadsFile, found.map((u) => JSON.stringify(u)).join('\n') + '\n');
    progress.next = Math.min(starts.at(-1) + batch, progress.target + 1);
    writeFileSync(progressFile, JSON.stringify(progress, null, 2));
    const done = progress.next - 1;
    const rate = (done - firstNext + 1) / Math.max(1, (now() - started) / 1000);
    const left = (progress.target - done) / Math.max(rate, 1e-9);
    log(`  block ${done} of ${progress.target} (${((done / progress.target) * 100).toFixed(1)}%), ${Math.round(rate)} blocks/s, about ${Math.ceil(left / 60)} min left${found.length ? `, +${found.length} uploads` : ''}`);
  }
  progress.blocksDone = true;
  writeFileSync(progressFile, JSON.stringify(progress, null, 2));

  // Every contract found, with its newest code fingerprint and token details.
  const uploads = existsSync(uploadsFile) ? readFileSync(uploadsFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  const byContract = new Map();
  for (const u of uploads) {
    const seen = byContract.get(u.contract);
    // A batch repeated after a stop can list the same upload twice: count each transaction once.
    if (!seen) byContract.set(u.contract, { address: u.contract, firstUpload: { height: u.height, tx: u.tx }, uploadTxs: new Set([u.tx]) });
    else seen.uploadTxs.add(u.tx);
  }
  log(`Found ${byContract.size} contracts. Reading each one's code fingerprint and token details...`);
  const contracts = [];
  let n = 0;
  for (const c of [...byContract.values()].sort((a, b) => a.firstUpload.height - b.firstUpload.height)) {
    const row = { address: c.address, firstUpload: c.firstUpload, uploads: c.uploadTxs.size };
    try { row.codeSha256 = await codeSha256(call, c.address); } catch (e) { row.codeError = e.message.slice(0, 200); }
    row.token = await tokenInfo(call, c.address);
    contracts.push(row);
    n += 1;
    if (n % 100 === 0) log(`  ${n} of ${byContract.size}`);
  }
  const index = {
    standard: INDEX_STANDARD, chainId, scannedTo: progress.target, headId: progress.headId,
    generatedAt: new Date(now()).toISOString(), contracts,
  };
  const indexFile = join(out, 'contract-index.json');
  const json = JSON.stringify(index, null, 1) + '\n';
  writeFileSync(indexFile, json);
  // A packed copy to hand back (GitHub takes .gz files in issue comments).
  const packedFile = `${indexFile}.gz`;
  writeFileSync(packedFile, gzipSync(json));
  log(`Done: ${contracts.length} contracts, ${contracts.filter((c) => c.token).length} of them tokens. Saved: ${indexFile}`);
  return { index, indexFile, packedFile };
}

function parseArgs(argv) {
  const args = { node: 'http://127.0.0.1:8080', out: DEFAULT_OUT, batch: 100, parallel: 8 };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (argv[i] === '--node') args.node = value;
    else if (argv[i] === '--out') args.out = value;
    else if (argv[i] === '--batch') args.batch = Number(value);
    else if (argv[i] === '--parallel') args.parallel = Number(value);
    else if (argv[i] === '--to') args.to = Number(value);
    else throw new Error(`unknown option ${argv[i]}`);
    i += 1;
  }
  if (!/^https?:\/\/[^\s]+$/.test(args.node)) throw new Error('--node must be a web address like http://127.0.0.1:8080');
  for (const k of ['batch', 'parallel']) if (!Number.isInteger(args[k]) || args[k] < 1 || args[k] > 1000) throw new Error(`--${k} must be a whole number from 1 to 1000`);
  return args;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const { packedFile } = await scan(args);
    console.log('\nTo hand it back: open https://github.com/bawcejawn/Koinos-Tools/issues/new?title=Contract%20scan%20result');
    console.log(`and drag this file into the comment box: ${packedFile}`);
  } catch (e) {
    console.error(`\nError: ${e.message}`);
    process.exitCode = 1;
  }
}

export { parseArgs };
