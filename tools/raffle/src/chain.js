// Reads the deciding blocks of a draw from a Koinos node, with plain JSON-RPC.
// READ ONLY: only the methods in READ_METHODS can be called; nothing is ever signed or sent.
// No dependencies: runs in Node 22+ and in the browser.

import { DECIDING_BLOCKS } from './draw.js';

export const NETWORKS = {
  mainnet: { label: 'Koinos mainnet', rpc: 'https://api.koinos.io' },
  local: { label: 'the local test chain', rpc: 'http://127.0.0.1:8280' },
};
export const READ_METHODS = ['chain.get_head_info', 'block_store.get_blocks_by_height', 'chain.get_chain_id'];
export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const BLOCK_MS = 3000;
const DIGITS = /^\d{1,20}$/;
const BLOCK_ID = /^0x[0-9a-f]{4,128}$/;

export async function rpc(url, method, params, { timeoutMs = 15_000, fetchFn = globalThis.fetch } = {}) {
  if (!READ_METHODS.includes(method)) throw new Error(`${method} is not a read method this tool may call`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  let body;
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: controller.signal,
    });
    // The time limit covers the whole answer: one that starts and then stalls is given up too.
    if (res.ok) body = await res.json().catch((e) => {
      if (controller.signal.aborted) throw e;
      return undefined; // not JSON
    });
  } catch {
    throw new Error(controller.signal.aborted ? `The node did not answer within ${Math.round(timeoutMs / 1000)} seconds.` : 'Could not reach the node.');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new Error(`The node answered HTTP ${res.status}.`);
  if (body === undefined) throw new Error('The node\'s answer is not JSON.');
  if (body?.error) throw new Error(`The node said: ${String(body.error.message ?? 'error').slice(0, 200)}`);
  if (!body || typeof body !== 'object' || !('result' in body)) throw new Error('The node\'s answer is not JSON-RPC.');
  return body.result ?? {};
}

const height = (value, what) => {
  const text = String(value ?? '0');
  if (!DIGITS.test(text)) throw new Error(`The node sent a bad ${what}.`);
  return Number(text);
};

/**
 * When the start block was made, in the reader's own time like their chat shows, so a message posted too late stands
 * out: whoever locks names after the block exists can try many locks and keep the one they like.
 */
export function postedBefore(start, time, locale) {
  const when = new Date(time).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'medium' });
  return `Block ${start} was made on ${when} (your time). Look at the time of the organizer's message: if it was posted later than that, ask for a new draw.`;
}

// The chain id a node says it is on (to refuse an unofficial node that claims to be mainnet).
export async function readChainId(url, opts) {
  const r = await rpc(url, 'chain.get_chain_id', {}, opts);
  const id = String(r.chain_id ?? '');
  if (!/^[A-Za-z0-9_=-]{8,120}$/.test(id)) throw new Error('The node sent a bad chain id.');
  return id;
}

export async function readHead(url, opts) {
  const r = await rpc(url, 'chain.get_head_info', {}, opts);
  const id = String(r.head_topology?.id ?? '');
  if (!BLOCK_ID.test(id)) throw new Error('The node sent a bad head block id.');
  return {
    height: height(r.head_topology?.height, 'head height'),
    id,
    irreversible: height(r.last_irreversible_block, 'irreversible height'),
    time: height(r.head_block_time, 'head time'),
  };
}

/**
 * The 5 deciding blocks of a draw that starts at height `start`: the blocks at start..start+4 (Koinos makes a
 * block at every height). ready is false until the last one is irreversible (about 60 blocks behind the head),
 * because until then a recent block could still be replaced. Then blocks holds { height, id, time }.
 */
export async function readDecidingBlocks(url, start, opts) {
  const s = Number(start);
  if (!Number.isSafeInteger(s) || s < 1) throw new Error('Bad start block.');
  const last = s + DECIDING_BLOCKS - 1;
  const head = await readHead(url, opts);
  if (head.irreversible < last) {
    const left = last - head.irreversible;
    return { ready: false, head, last, blocksLeft: left, msLeft: left * BLOCK_MS };
  }
  const r = await rpc(url, 'block_store.get_blocks_by_height', {
    head_block_id: head.id, ancestor_start_height: String(s), num_blocks: DECIDING_BLOCKS, return_block: true, return_receipt: false,
  }, opts);
  const items = Array.isArray(r.block_items) ? r.block_items : [];
  if (items.length !== DECIDING_BLOCKS) throw new Error('The node did not send the 5 deciding blocks.');
  const blocks = items.map((b, i) => {
    const id = String(b?.block_id ?? '');
    const h = height(b?.block_height, 'block height');
    if (!BLOCK_ID.test(id) || h !== s + i) throw new Error('The node sent the wrong blocks.');
    return { height: h, id, time: height(b?.block?.header?.timestamp, 'block time') };
  });
  return { ready: true, head, last, blocks };
}
