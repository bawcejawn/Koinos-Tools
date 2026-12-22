// The starter kit's read-only Koinos client: one shared way for new tools to read the chain, so each
// tool does not write its own JSON-RPC helper again (the repo audit counted about ten near-copies).
// Runs in the browser and in Node.js 22+, plain fetch, no dependencies.
//
// What it gets right, so a new tool does too:
//  - READ ONLY. Only methods in READ_METHODS can be called; anything that writes is refused before any
//    request is made (hard rule 4: nothing here writes to mainnet). tests/read-only-rpc.test.js checks it.
//  - Bytes go to the node as base64url WITH "=" padding. The Koinos JSON-RPC service refuses unpadded
//    base64 whose length is not a multiple of 4 ("Unable to translate request"): the wallet scanner bug.
//  - Addresses are checked against their checksum first, so a typo is a plain message, not an empty wallet.
//  - A time limit on every call, and the next node is tried only when a node fails (no answer, HTTP error).
//    When the chain itself refuses a call, every node would say the same, so that error is shown at once.
//  - Public nodes limit bursts. api.koinos.io answers a burst with no CORS header, so the browser only says
//    "Failed to fetch" (not 429). So when every node failed, the whole round is tried again after a growing,
//    jittered wait (Retry-After is honoured), and at most MAX_PARALLEL calls run at once per reader.
//  - Error messages are plain words, and network failures say "No node answered", which the shared
//    site/assets/errors.js plainError() turns into its one "Could not reach a Koinos node" line.
//
// It never decodes with an ABI from the chain or from a person (CVE-2026-41242 in koilib's browser
// bundle): it only returns bytes; a tool decodes them with its own fixed code or a built-in ABI.

export const NETWORKS = Object.freeze({
  mainnet: Object.freeze({
    label: 'Koinos mainnet',
    nodes: Object.freeze(['https://api.koinos.io', 'https://api.koinosblocks.com']),
    chainId: 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==',
    koin: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK',
  }),
  // The local test chain kit (tools/local-chain) on this computer. Every start is a fresh chain, so
  // its chain id and KOIN contract are not fixed: pass koin to createReader when a tool needs it.
  local: Object.freeze({
    label: 'Local test chain (this computer)',
    nodes: Object.freeze(['http://127.0.0.1:8280']),
    chainId: null,
    koin: null,
  }),
});

export const READ_METHODS = Object.freeze([
  'chain.get_head_info',
  'chain.get_chain_id',
  'chain.get_account_rc',
  'chain.get_account_nonce',
  'chain.read_contract',
  'chain.get_contract_meta',
  'chain.get_resource_limits',
  'mempool.get_reserved_account_rc',
  'mempool.get_pending_nonce',
  'block_store.get_blocks_by_height',
  'block_store.get_blocks_by_id',
  'account_history.get_account_history',
  'transaction_store.get_transactions_by_id',
  'contract_meta_store.get_contract_meta',
  'chain.invoke_system_call', // only the read-only system calls in READ_SYSTEM_CALLS (checked in call())
]);

// System calls a tool may invoke through chain.invoke_system_call: read-only ones only.
// 112 = get_contract_metadata (the code fingerprint an address runs now and its authorize switches).
export const GET_CONTRACT_METADATA = 112;
export const READ_SYSTEM_CALLS = Object.freeze([GET_CONTRACT_METADATA]);

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_RETRIES = 3; // extra rounds over all nodes after the first
export const MAX_PARALLEL = 3;
/** The wait before retry round `attempt` (0, 1, 2...): about 0.5 s, 1 s, 2 s..., give or take a quarter. */
export const retryWait = (attempt, random = Math.random) => Math.round(500 * 2 ** attempt * (0.75 + random() / 2));
// KCS-4 balance_of, the same entry point koilib's tokenAbi uses.
export const BALANCE_OF = 0x5c721497;
export const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
const U64_MAX = 0xffffffffffffffffn;

export class ChainError extends Error {
  /** kind: refused (not a read method), network, timeout, http, chain (the node said no), bad-answer. */
  constructor(message, kind) {
    super(message);
    this.name = 'ChainError';
    this.kind = kind;
  }
}

// ---- bytes ----

/** Bytes -> base64url WITH "=" padding (what the node accepts). */
export function bytesToBase64url(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_');
}

/** base64url or base64, padded or not -> bytes. Throws ChainError('bad-answer') on anything else. */
export function base64urlToBytes(text) {
  const b64 = String(text ?? '').replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]*$/.test(b64) || b64.length % 4 === 1) throw new ChainError('The node sent back data that is not base64.', 'bad-answer');
  const bin = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function base58Decode(text) {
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

export function base58Encode(bytes) {
  let n = 0n;
  for (const b of bytes) n = (n << 8n) | BigInt(b);
  let out = '';
  while (n > 0n) {
    out = BASE58[Number(n % 58n)] + out;
    n /= 58n;
  }
  for (const b of bytes) {
    if (b !== 0) break;
    out = `1${out}`;
  }
  return out;
}

async function sha256(bytes) {
  return new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes));
}

/** True when text looks like a Koinos address (shape only; addressBytes also checks the checksum). */
export const isAddress = (text) => ADDRESS.test(String(text ?? '').trim());

/** A Koinos address -> its 25 bytes, after checking the checksum. Throws a plain-words Error. */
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

// ---- protobuf, just enough for KCS-4 style arguments and answers ----

function varintBytes(value) {
  let v = BigInt(value);
  const out = [];
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v > 0n) b |= 0x80;
    out.push(b);
  } while (v > 0n);
  return out;
}

/** A protobuf field holding bytes (wire type 2): field number, then length, then the bytes. */
export function bytesField(field, bytes) {
  return Uint8Array.from([...varintBytes((field << 3) | 2), ...varintBytes(bytes.length), ...bytes]);
}

/** A protobuf field holding a uint64 (wire type 0). */
export function uint64Field(field, value) {
  const v = BigInt(value);
  if (v < 0n || v > U64_MAX) throw new Error('number out of range for uint64');
  return Uint8Array.from([...varintBytes(field << 3), ...varintBytes(v)]);
}

/** Joins byte arrays (to build a message from fields). */
export const concatBytes = (...parts) => Uint8Array.from(parts.flatMap((p) => [...p]));

/**
 * Reads a protobuf message into { fieldNumber: [values] }: varints as BigInt, bytes fields as
 * Uint8Array (a nested message is bytes too: read it again). Fixed 32/64-bit fields are skipped.
 */
export function readFields(bytes) {
  const out = {};
  let at = 0;
  const varint = () => {
    let value = 0n;
    let shift = 0n;
    for (let i = 0; i < 10; i += 1) {
      if (at >= bytes.length) throw new ChainError('The node sent back a cut-off answer.', 'bad-answer');
      const b = bytes[at];
      at += 1;
      value |= BigInt(b & 0x7f) << shift;
      if ((b & 0x80) === 0) return value;
      shift += 7n;
    }
    throw new ChainError('The node sent back a bad number.', 'bad-answer');
  };
  while (at < bytes.length) {
    const tag = varint();
    const field = Number(tag >> 3n);
    const wire = tag & 7n;
    let value;
    if (wire === 0n) value = varint();
    else if (wire === 2n) {
      const len = Number(varint());
      if (at + len > bytes.length) throw new ChainError('The node sent back a cut-off answer.', 'bad-answer');
      value = bytes.slice(at, at + len);
      at += len;
    } else if (wire === 1n) { at += 8; continue; } else if (wire === 5n) { at += 4; continue; } else throw new ChainError('The node sent back data this tool cannot read.', 'bad-answer');
    (out[field] ??= []).push(value);
  }
  if (at > bytes.length) throw new ChainError('The node sent back a cut-off answer.', 'bad-answer');
  return out;
}

/** get_contract_metadata's answer (see contractCode). Fixed decoding, no ABI. */
export function decodeContractMetadata(bytes) {
  const inner = readFields(bytes)[1]?.[0];
  if (!(inner instanceof Uint8Array)) return { exists: false };
  const f = readFields(inner);
  const hash = f[1]?.[0];
  if (!(hash instanceof Uint8Array) || hash.length === 0) return { exists: false };
  let raw;
  if (hash.length === 34 && hash[0] === 0x12 && hash[1] === 0x20) raw = hash.subarray(2);
  else if (hash.length === 32) raw = hash;
  else throw new ChainError('The node sent a code fingerprint in an unknown format.', 'bad-answer');
  const bool = (n) => { const v = f[n]?.[f[n].length - 1]; return typeof v === 'bigint' && v !== 0n; };
  return {
    exists: true,
    codeSha256: [...raw].map((b) => b.toString(16).padStart(2, '0')).join(''),
    system: bool(2),
    switches: { authorizesCallContract: bool(3), authorizesTransactionApplication: bool(4), authorizesUploadContract: bool(5) },
  };
}

/** A uint64 field of a message (BigInt), 0n when absent (protobuf leaves out zero values). */
export function uint64Of(bytes, field = 1) {
  const v = readFields(bytes)[field]?.[0] ?? 0n;
  if (typeof v !== 'bigint' || v > U64_MAX) throw new ChainError('The node sent back a number out of range.', 'bad-answer');
  return v;
}

// ---- numbers for people ----

/** An integer amount (BigInt, number or digits) in the smallest unit -> plain decimal text, exact. */
export function formatUnits(value, decimals = 8) {
  const v = BigInt(value);
  const sign = v < 0n ? '-' : '';
  const s = (v < 0n ? -v : v).toString().padStart(decimals + 1, '0');
  const whole = s.slice(0, s.length - decimals);
  const frac = decimals ? s.slice(s.length - decimals).replace(/0+$/, '') : '';
  return `${sign}${whole}${frac ? `.${frac}` : ''}`;
}

/** Plain decimal text -> integer in the smallest unit (BigInt). Refuses more decimals than allowed. */
export function parseUnits(text, decimals = 8) {
  const t = String(text ?? '').trim();
  const m = t.match(/^(\d{1,20})(?:\.(\d+))?$/);
  if (!m) throw new Error('Type an amount like 12 or 0.5 (digits and one dot, no commas).');
  const frac = m[2] ?? '';
  if (frac.length > decimals) throw new Error(`At most ${decimals} digits after the dot.`);
  const value = BigInt(m[1] + frac.padEnd(decimals, '0'));
  // Audit AB-146: no token can hold more than u64; a bigger number would wrap when written.
  if (value > 2n ** 64n - 1n) throw new Error('That is more than a Koinos token can hold.');
  return value;
}

// ---- the client ----

/**
 * A read-only client. network: 'mainnet' or 'local' (NETWORKS), or give nodes yourself.
 * Returns { network, nodes, koin, call, headInfo, chainId, accountRc, readContract, balanceOf }.
 */
export function createReader({
  network = 'mainnet', nodes, koin, timeoutMs = DEFAULT_TIMEOUT_MS, retries = DEFAULT_RETRIES, parallel = MAX_PARALLEL,
  fetch: fetchImpl = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random,
} = {}) {
  const preset = NETWORKS[network];
  if (!preset && !nodes) throw new Error(`Unknown network "${network}". Use mainnet or local, or give nodes.`);
  const list = [...(nodes ?? preset.nodes)];
  if (!list.length) throw new Error('Give at least one node.');
  for (const url of list) {
    const u = new URL(url);
    const local = u.hostname === '127.0.0.1' || u.hostname === 'localhost';
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) throw new Error(`Nodes must use https (or http on this computer): ${url}`);
  }

  async function once(url, method, params) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await ask(url, method, params, controller.signal);
    } finally {
      clearTimeout(timer); // only now: an answer that starts and then stalls is timed too
    }
  }

  async function ask(url, method, params, signal) {
    const late = () => new ChainError(`No answer within ${Math.round(timeoutMs / 1000)} seconds from ${url}.`, 'timeout');
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        signal,
      });
    } catch (e) {
      throw signal.aborted
        ? late()
        : new ChainError(`Could not reach ${url} (${e?.message ?? 'network error'}).`, 'network');
    }
    if (!res.ok) {
      const e = new ChainError(`${url} answered HTTP ${res.status}.`, 'http');
      const after = Number(res.headers?.get?.('retry-after'));
      if (Number.isFinite(after) && after > 0) e.retryAfterMs = Math.min(after, 10) * 1000;
      throw e;
    }
    let json;
    try {
      json = await res.json();
    } catch {
      if (signal.aborted) throw late();
      throw new ChainError(`${url} did not answer with JSON.`, 'bad-answer');
    }
    if (json?.error) throw new ChainError(`The node said: ${String(json.error.message ?? json.error.data ?? 'error').slice(0, 300)}`, 'chain');
    if (!json || typeof json !== 'object' || !('result' in json)) throw new ChainError(`${url} sent an answer with no result.`, 'bad-answer');
    return json.result ?? {};
  }

  // At most `parallel` calls at once: bursts are what public nodes refuse.
  let running = 0;
  const queue = [];
  async function slot(fn) {
    if (running >= parallel) await new Promise((r) => queue.push(r));
    running += 1;
    try {
      return await fn();
    } finally {
      running -= 1;
      queue.shift()?.();
    }
  }

  async function call(method, params = {}) {
    if (!READ_METHODS.includes(method)) throw new ChainError(`${method} is not a read method: this tool only reads the chain.`, 'refused');
    if (method === 'chain.invoke_system_call' && !(READ_SYSTEM_CALLS.includes(params?.id) && params?.name === undefined)) {
      throw new ChainError('Only read-only system calls are allowed: this tool only reads the chain.', 'refused');
    }
    return slot(async () => {
      let failed = [];
      let strange = null;
      for (let attempt = 0; ; attempt += 1) {
        failed = [];
        strange = null;
        let wait = 0;
        for (const url of list) {
          try {
            return await once(url, method, params);
          } catch (e) {
            if (e.kind === 'chain') throw e;
            if (e.kind === 'bad-answer') strange = e; // a broken node: the next one may be fine
            failed.push(e.message);
            wait = Math.max(wait, e.retryAfterMs ?? 0);
          }
        }
        if (strange) throw strange;
        if (attempt >= retries) break;
        // Retries are for busy nodes that answer "not now". When every node stays silent for the whole time limit, one
        // more round is enough: more would keep a person waiting well over a minute to hear it.
        if (attempt >= 1 && failed.every((m) => m.startsWith('No answer within'))) break;
        await sleep(wait || retryWait(attempt, random));
      }
      throw new ChainError(`No node answered. ${failed.join(' ')}`, 'network');
    });
  }

  return {
    network,
    nodes: list,
    koin: koin ?? preset?.koin ?? null,
    call,
    /** { height (number), id, time (ms), lastIrreversible (number) } */
    async headInfo() {
      const r = await call('chain.get_head_info');
      const height = Number(r?.head_topology?.height);
      if (!Number.isSafeInteger(height) || height < 0) throw new ChainError('The node sent back a bad block height.', 'bad-answer');
      return { height, id: r.head_topology.id ?? null, time: Number(r.head_block_time ?? 0), lastIrreversible: Number(r.last_irreversible_block ?? 0) };
    },
    async chainId() {
      return (await call('chain.get_chain_id')).chain_id ?? null;
    },
    /** The Mana an address can spend now, in the smallest unit (BigInt; 8 decimals, like KOIN). */
    async accountRc(address) {
      await addressBytes(address);
      const r = await call('chain.get_account_rc', { account: String(address).trim() });
      const rc = String(r?.rc ?? '0'); // left out when 0
      if (!/^\d{1,20}$/.test(rc)) throw new ChainError('The node sent back a bad Mana number.', 'bad-answer');
      return BigInt(rc);
    },
    /** Calls a contract's read function. args: Uint8Array (protobuf). Returns the answer's bytes. */
    async readContract(contractId, entryPoint, args = new Uint8Array()) {
      await addressBytes(contractId);
      if (!Number.isInteger(entryPoint) || entryPoint < 0 || entryPoint > 0xffffffff) throw new Error('entry point must be a 32-bit number');
      const r = await call('chain.read_contract', { contract_id: String(contractId).trim(), entry_point: entryPoint, args: bytesToBase64url(args) });
      return base64urlToBytes(r?.result ?? '');
    },
    /**
     * The code an address runs now (get_contract_metadata): { exists: false } for a plain wallet, else
     * { exists: true, codeSha256 (hex), system, switches: { authorizesCallContract,
     * authorizesTransactionApplication, authorizesUploadContract } }.
     */
    async contractCode(address) {
      const bytes = await addressBytes(address);
      const r = await call('chain.invoke_system_call', { id: GET_CONTRACT_METADATA, args: bytesToBase64url(bytesField(1, bytes)) });
      return decodeContractMetadata(base64urlToBytes(r?.value ?? ''));
    },
    /** A KCS-4 token balance in the smallest unit (BigInt). */
    async balanceOf(token, owner) {
      const ownerBytes = await addressBytes(owner);
      return uint64Of(await this.readContract(token, BALANCE_OF, bytesField(1, ownerBytes)));
    },
  };
}
