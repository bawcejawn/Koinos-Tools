// Reads what the burn and block reward calculator needs from a Koinos node, with plain JSON-RPC.
// READ ONLY: only the methods in READ_METHODS can be called; nothing is ever signed or sent.
// No dependencies: runs in Node 22+ and in the browser.

import {
  addressBytes, argsBase64, base58Encode, base64ToBytes, decodeFields, encodeField1, readSystemAddress,
} from '../../upgrade-transparency/src/upgrades.js';

export const MAINNET_CHAIN_ID = 'EiBZK_GGVP0H_fXVAM3j6EAuz3-B-l3ejxRSewi7qIBfSA==';
export const DEFAULT_NODES = ['https://api.koinos.io', 'https://api.koinosblocks.com'];
// Mainnet addresses, used only when the node can't say which address a system name points to.
export const MAINNET = {
  koin: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK',
  vhp: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq',
  pob: '159myq5YUhhoVWu3wsHKHiJYKPKGUrGiyv',
};
// Entry points (koinos-proto, docs.koinos.io/architecture/proof-of-burn).
export const ENTRY = {
  totalSupply: 0xb0da3934,
  balanceOf: 0x5c721497,
  getConsensusParameters: 0x5fd7ac0f,
  getMetadata: 0xfcf7a68f,
};
export const READ_METHODS = new Set([
  'chain.get_chain_id',
  'chain.get_head_info',
  'chain.read_contract',
  'chain.invoke_system_call',
  'block_store.get_blocks_by_height',
]);
export const MAX_BLOCKS_PER_CALL = 1000;
const DIGITS = /^\d{1,30}$/;

export class ChainError extends Error {
  constructor(message, kind) {
    super(message);
    this.name = 'ChainError';
    this.kind = kind; // timeout, network, http, chain, bad-answer
  }
}

// One read call, with a time limit. A node that says "too many requests" (HTTP 429) is asked again
// after 1, 2, then 4 seconds.
export async function rpcCall(url, method, params, {
  timeoutMs = 15_000, fetchFn = globalThis.fetch, retries = 3, sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
} = {}) {
  if (!READ_METHODS.has(method)) throw new Error(`${method} is not a read method this tool may call`);
  for (let attempt = 0; ; attempt += 1) {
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
      if (controller.signal.aborted) throw new ChainError(`no answer from the node within ${Math.round(timeoutMs / 1000)} seconds`, 'timeout');
      throw new ChainError('could not connect to the node', 'network');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 429 && attempt < retries) {
      await sleep(1000 * 2 ** attempt);
      continue;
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
}

function digits(value, what) {
  const text = value === undefined || value === null ? '0' : String(value);
  if (!DIGITS.test(text)) throw new ChainError(`bad ${what} in the answer`, 'bad-answer');
  return BigInt(text);
}

function bytesOf(text) {
  try {
    return base64ToBytes(text ?? '');
  } catch {
    throw new ChainError('bad data in the answer', 'bad-answer');
  }
}

function fields(bytes) {
  try {
    return decodeFields(bytes);
  } catch (e) {
    throw new ChainError(e.message, 'bad-answer');
  }
}

// The last value of a number field, as a BigInt (0 when protobuf left it out, as it does for 0).
function num(f, n) {
  const v = f[n]?.[f[n].length - 1];
  if (v === undefined) return 0n;
  if (typeof v !== 'bigint') throw new ChainError('unexpected data in the answer', 'bad-answer');
  return v;
}

async function readContract(url, contract, entry, args, opts) {
  const result = await rpcCall(url, 'chain.read_contract', { contract_id: contract, entry_point: entry, args: argsBase64(args) }, opts);
  return bytesOf(result?.result ?? '');
}

// KCS-4 total_supply of a token (satoshi, 8 decimals for KOIN and VHP).
export async function readTotalSupply(url, token, opts) {
  return num(fields(await readContract(url, token, ENTRY.totalSupply, new Uint8Array(0), opts)), 1);
}

// KCS-4 balance_of.
export async function readBalance(url, token, owner, opts) {
  const args = encodeField1(await addressBytes(owner));
  return num(fields(await readContract(url, token, ENTRY.balanceOf, args, opts)), 1);
}

// PoB get_consensus_parameters -> { inflationRate, burnPercent, blockIntervalMs, quantumMs }.
// Rates are parts per million (1,000,000 = 100%), as the contract keeps them.
export async function readConsensusParameters(url, pob, opts) {
  const outer = fields(await readContract(url, pob, ENTRY.getConsensusParameters, new Uint8Array(0), opts));
  const inner = outer[1]?.[0];
  if (!(inner instanceof Uint8Array)) throw new ChainError('the PoB contract sent no consensus parameters', 'bad-answer');
  const f = fields(inner);
  const params = {
    inflationRate: num(f, 1),
    burnPercent: num(f, 2),
    blockIntervalMs: num(f, 3),
    quantumMs: num(f, 4),
  };
  if (params.blockIntervalMs === 0n) throw new ChainError('the PoB contract says the block interval is 0', 'bad-answer');
  return params;
}

// PoB get_metadata -> { lastBlockTime, nextFundPaymentTime }. A next fund payment time means the
// PoB contract is the version with the Koinos Fund (half of each block's new KOIN goes to the fund).
export async function readPobMetadata(url, pob, opts) {
  const outer = fields(await readContract(url, pob, ENTRY.getMetadata, new Uint8Array(0), opts));
  const inner = outer[1]?.[0];
  const f = inner instanceof Uint8Array ? fields(inner) : {};
  return { lastBlockTime: num(f, 3), nextFundPaymentTime: num(f, 4) };
}

// koin, vhp and pob addresses: from the chain's name service, else mainnet's.
export async function readSystemAddresses(url, opts = {}) {
  const out = {};
  for (const name of ['koin', 'vhp', 'pob']) {
    let address = null;
    try {
      address = await readSystemAddress(url, name, opts);
    } catch {
      address = null;
    }
    out[name] = address ?? MAINNET[name];
  }
  return out;
}

const isMint = (name) => /(^|[._])mint(_event)?$/.test(String(name ?? ''));
const isBurn = (name) => /(^|[._])burn(_event)?$/.test(String(name ?? ''));

// One token event's { address, value }: mint_event and burn_event are { bytes 1, uint64 2 }.
function tokenEvent(data) {
  const f = fields(bytesOf(data));
  const who = f[1]?.[0];
  return { address: who instanceof Uint8Array && who.length === 25 ? base58Encode(who) : '', value: num(f, 2) };
}

// One block from block_store, with its receipt -> who signed it and what the block itself minted and
// burned (block events only, not transactions): { height, time, signer, minted: [{address, value}],
// vhpBurned: [{address, value}] }.
export function blockRewards(item, { koin, vhp }) {
  const header = item?.block?.header ?? {};
  const events = Array.isArray(item?.receipt?.events) ? item.receipt.events : [];
  const minted = [];
  const vhpBurned = [];
  for (const e of events) {
    if (e?.source === koin && isMint(e.name)) minted.push(tokenEvent(e.data));
    else if (e?.source === vhp && isBurn(e.name)) vhpBurned.push(tokenEvent(e.data));
  }
  return {
    height: Number(digits(item?.block_height ?? header.height, 'block height')),
    time: Number(digits(header.timestamp, 'block time')),
    signer: String(header.signer ?? ''),
    minted,
    vhpBurned,
  };
}

/**
 * The newest `count` blocks: who produced them and what each block minted. Asks in parts of at most
 * 1,000 blocks, all from the same head block.
 */
export async function readRecentBlocks(url, { count = 600, koin, vhp, ...opts } = {}) {
  const head = await rpcCall(url, 'chain.get_head_info', {}, opts);
  const headId = head?.head_topology?.id;
  const headHeight = Number(digits(head?.head_topology?.height, 'head height'));
  if (typeof headId !== 'string' || !headId) throw new ChainError('bad head block in the answer', 'bad-answer');
  const want = Math.max(1, Math.min(Math.floor(count), headHeight));
  const blocks = [];
  for (let start = headHeight - want + 1; start <= headHeight; start += MAX_BLOCKS_PER_CALL) {
    const num_blocks = Math.min(MAX_BLOCKS_PER_CALL, headHeight - start + 1);
    const result = await rpcCall(url, 'block_store.get_blocks_by_height', {
      head_block_id: headId, ancestor_start_height: start, num_blocks, return_block: true, return_receipt: true,
    }, opts);
    if (!Array.isArray(result?.block_items)) throw new ChainError('bad block list in the answer', 'bad-answer');
    for (const item of result.block_items) blocks.push(blockRewards(item, { koin, vhp }));
  }
  return { headHeight, blocks };
}

export async function readChainId(url, opts) {
  const result = await rpcCall(url, 'chain.get_chain_id', {}, opts);
  return String(result?.chain_id ?? '');
}

/**
 * Everything the calculator needs, read now: supplies, PoB settings, and who produced the newest
 * blocks with how much VHP each holds. Producers' VHP is read once per producer.
 */
export async function readNetwork(url, { blocks = 600, addresses, ...opts } = {}) {
  const chainId = await readChainId(url, opts);
  const sys = addresses ?? await readSystemAddresses(url, opts);
  const [koinSupply, vhpSupply, params, metadata, recent] = await Promise.all([
    readTotalSupply(url, sys.koin, opts),
    readTotalSupply(url, sys.vhp, opts),
    readConsensusParameters(url, sys.pob, opts),
    readPobMetadata(url, sys.pob, opts),
    readRecentBlocks(url, { count: blocks, koin: sys.koin, vhp: sys.vhp, ...opts }),
  ]);
  const counts = new Map();
  for (const b of recent.blocks) if (b.signer) counts.set(b.signer, (counts.get(b.signer) ?? 0) + 1);
  const producers = [];
  for (const [address, count] of counts) {
    producers.push({ address, blocks: count, vhp: await readBalance(url, sys.vhp, address, opts) });
  }
  producers.sort((a, b) => b.blocks - a.blocks || (a.address < b.address ? -1 : 1));
  return {
    chainId,
    addresses: sys,
    koinSupply,
    vhpSupply,
    params,
    fund: metadata.nextFundPaymentTime > 0n,
    headHeight: recent.headHeight,
    blocks: recent.blocks,
    producers,
  };
}
