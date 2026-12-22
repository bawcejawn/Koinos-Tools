// Reads ABIs from a Koinos node: the ABI a contract's uploader attached (kept by the node's
// contract_meta_store service), and a quick "does this contract answer these read-only functions"
// probe that shows an ABI really fits the code on chain.
//
// READ ONLY, enforced: the RPC helper refuses every method that is not on READ_METHODS. No key, no
// signing, nothing is sent. No dependencies: runs in Node 22+ and in the browser.

import { KOINOS_ADDRESS, normalizeAbi } from './abi.js';

export const READ_METHODS = Object.freeze([
  'chain.get_chain_id',
  'contract_meta_store.get_contract_meta',
  'chain.read_contract',
]);

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A JSON-RPC caller that can only read. Retries when the node says "too many requests" (HTTP 429).
export function readOnlyRpc(url, { fetchFn = globalThis.fetch, timeoutMs = 30_000, retries = 4, wait = sleep } = {}) {
  let id = 0;
  return async function call(method, params) {
    if (!READ_METHODS.includes(method)) throw new Error(`refused: ${method} is not a read-only method`);
    for (let attempt = 0; ; attempt += 1) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let res;
      let body;
      try {
        id += 1;
        res = await fetchFn(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
          signal: controller.signal,
        });
        if (res.ok) body = await res.json(); // inside the time limit too: an answer that stalls is given up
      } catch (e) {
        if (e?.name === 'AbortError') throw new Error(`${method}: no answer within ${timeoutMs / 1000} seconds`);
        throw new Error(`${method}: could not reach the node (${String(e?.message ?? e).slice(0, 120)})`);
      } finally {
        clearTimeout(timer);
      }
      if (res.status === 429 && attempt < retries) {
        await wait(1000 * 2 ** attempt);
        continue;
      }
      if (!res.ok) throw new Error(`${method}: the node answered HTTP ${res.status}`);
      if (body?.error) {
        const err = new Error(`${method}: ${String(body.error.message ?? '')} ${String(body.error.data ?? '')}`.trim().slice(0, 300));
        err.rpc = true; // the chain answered with an error (not a network problem)
        throw err;
      }
      if (!body || typeof body !== 'object' || !('result' in body)) throw new Error(`${method}: the node sent an answer with no result`);
      return body.result ?? {};
    }
  };
}

function checkAddress(address) {
  if (!KOINOS_ADDRESS.test(String(address ?? ''))) throw new Error('not a Koinos address');
}

// The ABI attached to a contract on chain:
//   { published: false }                    no ABI kept for this address
//   { published: true, abi }                a usable ABI (cleaned by normalizeAbi)
//   { published: true, error, raw? }         something is there, but it is not a usable ABI
export async function readChainAbi(call, address) {
  checkAddress(address);
  const result = await call('contract_meta_store.get_contract_meta', { contract_id: address });
  const text = result?.meta?.abi;
  if (typeof text !== 'string' || text.trim() === '') return { published: false };
  try {
    return { published: true, abi: normalizeAbi(text) };
  } catch (e) {
    return { published: true, error: e.message };
  }
}

// Calls each named read-only method with empty arguments. A method the contract does not have fails
// ("unknown entry point" or similar); one it has answers. Returns [{ name, ok, error? }].
export async function probe(call, address, abi, names) {
  checkAddress(address);
  const rows = [];
  for (const name of names) {
    const m = abi.methods[name];
    if (!m) { rows.push({ name, ok: false, error: 'not in the ABI' }); continue; }
    if (!m.read_only) { rows.push({ name, ok: false, error: 'not read-only: never probed' }); continue; }
    try {
      await call('chain.read_contract', { contract_id: address, entry_point: m.entry_point, args: '' });
      rows.push({ name, ok: true });
    } catch (e) {
      if (!e.rpc) throw e; // the node did not answer: that says nothing about the ABI
      rows.push({ name, ok: false, error: e.message.slice(0, 200) });
    }
  }
  return rows;
}

// Runs fn over items, at most `limit` at a time, keeping the order.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return out;
}
