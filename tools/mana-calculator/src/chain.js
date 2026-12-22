// Reads what the Mana calculator needs from a Koinos node, with plain JSON-RPC. READ ONLY: only the
// methods in READ_METHODS can be called, nothing is ever signed or sent. No dependencies: runs in
// Node and in the browser.

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const MAINNET_KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const DEFAULT_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
// KCS-4 balance_of (the same number koilib's tokenAbi uses).
export const BALANCE_OF = 0x5c721497;
export const READ_METHODS = new Set([
  'chain.get_head_info',
  'chain.get_chain_id',
  'chain.get_account_rc',
  'chain.read_contract',
  'mempool.get_reserved_account_rc',
  'block_store.get_blocks_by_height',
]);
export const MAX_BLOCKS_PER_CALL = 1000;

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const DIGITS = /^\d{1,30}$/;

export class ChainError extends Error {
  constructor(message, kind) {
    super(message);
    this.name = 'ChainError';
    this.kind = kind; // timeout, network, http, chain, bad-answer
  }
}

// Base58 text -> bytes (no checksum check; see addressBytes).
function base58Decode(text) {
  let n = 0n;
  for (const c of text) {
    const i = BASE58.indexOf(c);
    if (i < 0) throw new Error('not base58');
    n = n * 58n + BigInt(i);
  }
  const bytes = [];
  while (n > 0n) {
    bytes.unshift(Number(n & 0xffn));
    n >>= 8n;
  }
  for (const c of text) {
    if (c !== '1') break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

async function sha256(bytes) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

// A Koinos address as its 25 bytes, after checking its checksum (so a typo is caught here, not
// read as an empty account). Throws a plain-words Error.
export async function addressBytes(address) {
  const text = String(address ?? '').trim();
  if (!ADDRESS.test(text)) throw new Error('That is not a Koinos address (they start with 1 and have 26 to 35 letters and numbers).');
  const bytes = base58Decode(text);
  if (bytes.length !== 25) throw new Error('That is not a Koinos address (wrong length).');
  const check = await sha256(await sha256(bytes.subarray(0, 21)));
  for (let i = 0; i < 4; i += 1) {
    if (check[i] !== bytes[21 + i]) throw new Error('That address has a typo (its last letters do not match). Copy it again.');
  }
  return bytes;
}

function toBase64Url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  // Keeps the "=" padding: the node's JSON-RPC refuses args without it ("Unable to translate request").
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

function fromBase64Url(text) {
  // Nodes answer with padding ("=") at the end; the address format leaves it out.
  const b64 = String(text ?? '').replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*$/.test(b64)) throw new ChainError('bad data in the answer', 'bad-answer');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

// The args of balance_of: a protobuf message with the owner's address bytes as field 1.
export function balanceOfArgs(owner) {
  return toBase64Url(Uint8Array.from([0x0a, owner.length, ...owner]));
}

// Field 1 (a uint64) of a protobuf answer, as a BigInt; 0 when the answer is empty (protobuf leaves
// out zero values).
export function decodeUint64Field1(bytes) {
  let at = 0;
  let found = 0n;
  const varint = () => {
    let value = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      if (at >= bytes.length) throw new ChainError('cut-off answer from the node', 'bad-answer');
      const b = bytes[at];
      at += 1;
      value |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return value;
      shift += 7n;
    }
    throw new ChainError('bad number in the answer', 'bad-answer');
  };
  while (at < bytes.length) {
    const tag = varint();
    const field = tag >> 3n;
    const wire = tag & 7n;
    if (wire === 0n) {
      const v = varint();
      if (field === 1n) found = v;
    } else if (wire === 2n) {
      const len = Number(varint());
      at += len;
    } else if (wire === 1n) at += 8;
    else if (wire === 5n) at += 4;
    else throw new ChainError('unexpected data in the answer', 'bad-answer');
    if (at > bytes.length) throw new ChainError('cut-off answer from the node', 'bad-answer');
  }
  if (found > 0xffffffffffffffffn) throw new ChainError('number too big in the answer', 'bad-answer');
  return found;
}

// One JSON-RPC call with a time limit. Only READ_METHODS.
export async function rpcCall(url, method, params, { timeoutMs = 10_000, fetchImpl = globalThis.fetch } = {}) {
  if (!READ_METHODS.has(method)) throw new Error(`${method} is not a read method this tool may call`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let res;
  let body;
  try {
    res = await fetchImpl(url, {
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
    if (controller.signal.aborted) throw new ChainError(`no answer from the node within ${Math.round(timeoutMs / 1000)} seconds`, 'timeout');
    throw new ChainError('could not connect to the node', 'network');
  } finally {
    clearTimeout(timer);
  }
  if (!res.ok) throw new ChainError(`the node answered HTTP ${res.status}`, 'http');
  if (body === undefined) throw new ChainError('the node\'s answer is not JSON', 'bad-answer');
  if (body && typeof body === 'object' && body.error) {
    const msg = typeof body.error.message === 'string' ? body.error.message.slice(0, 200) : 'error';
    throw new ChainError(`the node said: ${msg}`, 'chain');
  }
  if (!body || typeof body !== 'object' || !('result' in body)) throw new ChainError('the node\'s answer is not JSON-RPC', 'bad-answer');
  return body.result ?? {};
}

function digits(value, what) {
  const text = value === undefined || value === null ? '0' : String(value);
  if (!DIGITS.test(text)) throw new ChainError(`bad ${what} in the answer`, 'bad-answer');
  return BigInt(text);
}

/**
 * KOIN balance, Mana now and Mana held for pending transactions, for one address.
 * Returns { address, koin, mana, reserved } (BigInt rc).
 */
export async function readAccount(url, address, { koinContract = MAINNET_KOIN, ...opts } = {}) {
  const owner = await addressBytes(address);
  const text = String(address).trim();
  const [balance, rc, held] = await Promise.all([
    rpcCall(url, 'chain.read_contract', { contract_id: koinContract, entry_point: BALANCE_OF, args: balanceOfArgs(owner) }, opts),
    rpcCall(url, 'chain.get_account_rc', { account: text }, opts),
    // Older nodes may not have this call: then nothing is known to be held.
    rpcCall(url, 'mempool.get_reserved_account_rc', { account: text }, opts).catch((e) => (e.kind === 'chain' ? {} : Promise.reject(e))),
  ]);
  return {
    address: text,
    koin: decodeUint64Field1(fromBase64Url(balance?.result ?? '')),
    mana: digits(rc?.rc, 'Mana'),
    reserved: digits(held?.rc, 'held Mana'),
  };
}

/**
 * The newest `count` blocks with their receipts: [{ height, transactions: [{ id, payer, rcUsed,
 * reverted, operations }] }]. Asks in parts of at most 1,000 blocks, all from the same head block.
 */
export async function readRecentTransactions(url, { count = 1000, ...opts } = {}) {
  const head = await rpcCall(url, 'chain.get_head_info', {}, opts);
  const headId = head?.head_topology?.id;
  const headHeight = Number(digits(head?.head_topology?.height, 'head height'));
  if (typeof headId !== 'string' || !headId) throw new ChainError('bad head block in the answer', 'bad-answer');
  const want = Math.max(1, Math.min(Math.floor(count), headHeight));
  const first = headHeight - want + 1;
  const out = [];
  for (let start = first; start <= headHeight; start += MAX_BLOCKS_PER_CALL) {
    const num = Math.min(MAX_BLOCKS_PER_CALL, headHeight - start + 1);
    const result = await rpcCall(url, 'block_store.get_blocks_by_height', {
      head_block_id: headId,
      ancestor_start_height: start,
      num_blocks: num,
      return_block: true,
      return_receipt: true,
    }, opts);
    if (!Array.isArray(result?.block_items)) throw new ChainError('bad block list in the answer', 'bad-answer');
    for (const item of result.block_items) out.push(blockTransactions(item));
  }
  return { headHeight, blocks: out };
}

// One block item from block_store -> { height, transactions }.
export function blockTransactions(item) {
  const height = Number(digits(item?.block_height, 'block height'));
  const txs = Array.isArray(item?.block?.transactions) ? item.block.transactions : [];
  const receipts = Array.isArray(item?.receipt?.transaction_receipts) ? item.receipt.transaction_receipts : [];
  const byId = new Map(receipts.map((r) => [r?.id, r]));
  const transactions = [];
  for (const tx of txs) {
    const receipt = byId.get(tx?.id);
    if (!receipt) continue;
    transactions.push({
      id: String(tx.id),
      payer: String(tx?.header?.payer ?? ''),
      rcUsed: digits(receipt.rc_used, 'Mana used'),
      reverted: receipt.reverted === true,
      operations: Array.isArray(tx.operations) ? tx.operations : [],
    });
  }
  return { height, transactions };
}

// The node's chain id (to make sure mainnet numbers come from mainnet).
export async function readChainId(url, opts) {
  const result = await rpcCall(url, 'chain.get_chain_id', {}, opts);
  return String(result?.chain_id ?? '');
}
