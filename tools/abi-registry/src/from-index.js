// Chain memory: takes the whole-chain contract index (koinos-contract-index/1, made by
// `npm run contract-scan`) and asks a node for the ABI of every contract in it. Writes:
//   <out>/abi-index.json        koinos-abi-index/1: every contract, and which ABI fits it (if any)
//   <out>/abis/<sha256>.json    each distinct ABI once, named by the sha256 of its clean JSON
// Copies of the same contract usually carry the same ABI, so the abis folder stays small.
//
// READ ONLY (see chain.js). RESUMABLE: each answer is saved as it comes, so a stop carries on.
//
//   npm run abi-registry -- from-index --index contract-index.json.gz --node http://127.0.0.1:8080

import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { ABI_INDEX_STANDARD, KOINOS_ADDRESS, canonicalJson, lookup } from './abi.js';
import { mapLimit, readChainAbi } from './chain.js';

export const CONTRACT_INDEX_STANDARD = 'koinos-contract-index/1';

export function readContractIndex(path) {
  let bytes = readFileSync(path);
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = gunzipSync(bytes, { maxOutputLength: 1024 * 1024 * 1024 });
  const index = JSON.parse(bytes.toString('utf8'));
  if (index?.standard !== CONTRACT_INDEX_STANDARD) throw new Error(`${path} is not a ${CONTRACT_INDEX_STANDARD} file`);
  if (!Array.isArray(index.contracts)) throw new Error(`${path} has no contracts list`);
  for (const c of index.contracts) if (!KOINOS_ADDRESS.test(String(c?.address ?? ''))) throw new Error(`${path}: bad address ${String(c?.address).slice(0, 40)}`);
  return index;
}

export const abiId = (abi) => createHash('sha256').update(canonicalJson(abi)).digest('hex');

export async function buildAbiIndex({
  index, call, out, registry, tokens = [], parallel = 2, log = console.log, now = () => Date.now(), expectChainId,
}) {
  if (expectChainId && index.chainId !== expectChainId) throw new Error(`the contract index is from another chain (${index.chainId})`);
  const chainId = (await call('chain.get_chain_id', {})).chain_id;
  if (chainId !== index.chainId) throw new Error(`the node is on chain ${chainId}, but the contract index is from ${index.chainId}`);
  mkdirSync(join(out, 'abis'), { recursive: true });
  const progressFile = join(out, 'abi-progress.jsonl');
  const done = new Map();
  if (existsSync(progressFile)) {
    for (const line of readFileSync(progressFile, 'utf8').split('\n')) {
      try {
        const row = JSON.parse(line);
        if (row.error) done.delete(row.address); // failed last time: ask again
        else done.set(row.address, row);
      } catch { /* half-written last line */ }
    }
  }
  const todo = index.contracts.filter((c) => !done.has(c.address));
  log(`${index.contracts.length} contracts in the index, ${done.size} already read, ${todo.length} to go.`);
  let n = 0;
  await mapLimit(todo, parallel, async (c) => {
    const row = { address: c.address };
    try {
      const found = await readChainAbi(call, c.address);
      if (found.abi) {
        row.abi = abiId(found.abi);
        const file = join(out, 'abis', `${row.abi}.json`);
        if (!existsSync(file)) writeFileSync(file, `${JSON.stringify(found.abi, null, 1)}\n`);
      } else if (found.error) row.badAbi = found.error.slice(0, 200);
    } catch (e) {
      row.error = e.message.slice(0, 200);
    }
    appendFileSync(progressFile, `${JSON.stringify(row)}\n`);
    done.set(c.address, row);
    n += 1;
    if (n % 100 === 0) log(`  ${n} of ${todo.length}`);
  });

  const abis = {};
  const contracts = index.contracts.map((c) => {
    const got = done.get(c.address) ?? {};
    const row = { address: c.address, codeSha256: c.codeSha256 ?? null };
    const known = lookup(c.address, { registry, tokens });
    if (known) row.known = { from: known.from, abi: known.abiId, name: known.name };
    if (got.abi) {
      row.chainAbi = got.abi;
      if (!abis[got.abi]) {
        const abi = JSON.parse(readFileSync(join(out, 'abis', `${got.abi}.json`), 'utf8'));
        abis[got.abi] = { file: `abis/${got.abi}.json`, methods: Object.keys(abi.methods), contracts: 0 };
      }
      abis[got.abi].contracts += 1;
    }
    if (got.badAbi) row.badAbi = got.badAbi;
    if (got.error) row.error = got.error;
    return row;
  });
  const result = {
    standard: ABI_INDEX_STANDARD,
    chainId,
    fromIndex: { standard: index.standard, scannedTo: index.scannedTo ?? null, generatedAt: index.generatedAt ?? null },
    generatedAt: new Date(now()).toISOString(),
    note: 'chainAbi = the ABI the uploader attached on chain (unchecked: may be wrong). known = a reviewed ABI from the Koinos Tools registry or token list.',
    abis,
    contracts,
  };
  writeFileSync(join(out, 'abi-index.json'), `${JSON.stringify(result, null, 1)}\n`);
  const withAbi = contracts.filter((c) => c.chainAbi).length;
  const failed = contracts.filter((c) => c.error).length;
  log(`Done: ${withAbi} of ${contracts.length} contracts have an ABI on chain (${Object.keys(abis).length} different ABIs)${failed ? `; ${failed} could not be read (run again to retry them)` : ''}.`);
  return result;
}
