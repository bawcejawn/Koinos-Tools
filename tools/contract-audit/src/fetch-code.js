// Downloads the code of every code family in chain memory from a public Koinos node, so it can be
// audited. A "code family" is every contract with the same code fingerprint (sha256 of its wasm).
// For each family one contract's upload is read from the block that holds it: the wasm, the ABI the
// uploader attached, and the three "this contract decides for itself" switches.
//
// READ ONLY, enforced: only chain.get_chain_id and block_store.get_blocks_by_height are ever called.
// No key, nothing is signed or sent. Meant to run in a GitHub Action (cloud sessions cannot reach
// public nodes); the files it writes are public chain data.
//
//   node tools/contract-audit/src/fetch-code.js --node https://api.koinos.io --out <folder>

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadMemory } from '../../chain-memory/src/memory.js';

export const READ_METHODS = Object.freeze(['chain.get_chain_id', 'block_store.get_blocks_by_height']);
export const FETCH_STANDARD = 'koinos-code-fetch/1';

export function readOnlyRpc(url, { fetchFn = globalThis.fetch, timeoutMs = 60_000 } = {}) {
  let id = 0;
  return async function call(method, params) {
    if (!READ_METHODS.includes(method)) throw new Error(`refused: ${method} is not a read-only method`);
    for (let attempt = 1; ; attempt += 1) {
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
        if (res.status === 429 && attempt < 5) throw Object.assign(new Error('busy'), { retry: true });
        if (!res.ok) throw new Error(`${method}: the node answered HTTP ${res.status}`);
        const body = await res.json();
        if (body?.error) throw new Error(`${method}: ${String(body.error.message ?? '')}`.slice(0, 300));
        return body?.result ?? {};
      } catch (e) {
        if (attempt >= 5) throw e;
        await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      } finally {
        clearTimeout(timer);
      }
    }
  };
}

export function decodeBytes(text) {
  const s = String(text ?? '').replace(/-/g, '+').replace(/_/g, '/');
  return new Uint8Array(Buffer.from(s, 'base64'));
}

export const sha256Hex = (bytes) => createHash('sha256').update(bytes).digest('hex');

// One family per code fingerprint, with the uploads that may hold that code, most likely first:
// contracts uploaded once (they certainly have it), then each member's uploads newest first.
export const MAX_TRIES = 8;
export function familyTargets({ index, uploads }) {
  const byContract = new Map();
  for (const u of uploads) byContract.set(u.contract, [...(byContract.get(u.contract) ?? []), u]);
  const families = new Map();
  for (const c of index.contracts) {
    const list = families.get(c.codeSha256) ?? [];
    const seen = new Set();
    const ups = (byContract.get(c.address) ?? []).filter((u) => !seen.has(u.tx) && seen.add(u.tx)).sort((a, b) => b.height - a.height);
    ups.forEach((u, i) => list.push({ address: c.address, once: c.uploads === 1, rank: i, height: u.height, tx: u.tx }));
    families.set(c.codeSha256, list);
  }
  return [...families].map(([codeSha256, list]) => ({
    codeSha256,
    candidates: list.sort((a, b) => Number(b.once) - Number(a.once) || a.rank - b.rank || b.height - a.height).slice(0, MAX_TRIES),
  }));
}

export function findUpload(result, contract, tx) {
  for (const item of result?.block_items ?? []) {
    for (const t of item?.block?.transactions ?? []) {
      if (tx && t.id !== tx) continue;
      for (const op of t?.operations ?? []) {
        if (op?.upload_contract?.contract_id === contract) return op.upload_contract;
      }
    }
  }
  return null;
}

export async function fetchFamily(call, headId, family, log = () => {}) {
  for (const c of family.candidates) {
    const result = await call('block_store.get_blocks_by_height', {
      head_block_id: headId, ancestor_start_height: String(c.height), num_blocks: 1, return_block: true, return_receipt: false,
    });
    const op = findUpload(result, c.address, c.tx);
    if (!op?.bytecode) { log(`${family.codeSha256.slice(0, 12)}: no upload of ${c.address} in block ${c.height}`); continue; }
    const wasm = decodeBytes(op.bytecode);
    const got = sha256Hex(wasm);
    if (got !== family.codeSha256) { log(`${family.codeSha256.slice(0, 12)}: upload of ${c.address} in block ${c.height} has code ${got.slice(0, 12)}`); continue; }
    return {
      wasm,
      info: {
        standard: FETCH_STANDARD,
        codeSha256: family.codeSha256,
        from: { address: c.address, height: c.height, tx: c.tx },
        abi: typeof op.abi === 'string' ? op.abi : null,
        authorizesCallContract: Boolean(op.authorizes_call_contract),
        authorizesTransactionApplication: Boolean(op.authorizes_transaction_application),
        authorizesUploadContract: Boolean(op.authorizes_upload_contract),
      },
    };
  }
  return null;
}

async function main(argv) {
  const arg = (name, d) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : d; };
  const node = arg('--node', 'https://api.koinos.io');
  const out = arg('--out', 'contract-code');
  const memory = loadMemory();
  const call = readOnlyRpc(node);
  const { chain_id: chainId } = await call('chain.get_chain_id', {});
  if (chainId !== memory.index.chainId) throw new Error(`the node is on chain ${chainId}, not mainnet`);
  mkdirSync(out, { recursive: true });
  const families = familyTargets(memory);
  let ok = 0; const missing = [];
  for (const [i, family] of families.entries()) {
    const file = join(out, `${family.codeSha256}.json`);
    if (existsSync(file)) { ok += 1; continue; }
    try {
      const got = await fetchFamily(call, memory.progress.headId, family, console.log);
      if (!got) { missing.push(family.codeSha256); continue; }
      writeFileSync(join(out, `${family.codeSha256}.wasm`), got.wasm);
      writeFileSync(file, `${JSON.stringify(got.info, null, 1)}\n`);
      ok += 1;
    } catch (e) {
      missing.push(family.codeSha256);
      console.log(`${family.codeSha256}: ${String(e.message).slice(0, 200)}`);
    }
    if ((i + 1) % 25 === 0) console.log(`${i + 1}/${families.length} families read`);
  }
  console.log(`${ok} of ${families.length} code families saved, ${missing.length} missing.`);
  writeFileSync(join(out, 'missing.json'), `${JSON.stringify(missing, null, 1)}\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
}
