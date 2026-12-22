// Reads pools and order books from a Koinos node (read-only JSON-RPC: chain.read_contract).
// Never signs or sends anything. Runs in Node and in the browser; no koilib needed.
//
// Every number read from the chain is checked before use, and every token a venue reports is
// compared with the token that was asked for, so a wrong or changed contract cannot slip a
// different token into a quote.

import { AmmError } from './amm.js';
import { addressField, base58Decode, encode, fieldMap, fromBase64Url, isAddress, stringField, uintField } from './proto.js';

export const ENTRY = Object.freeze({
  // KCS-4 token
  balanceOf: 0x5c721497,
  decimals: 0xee80fd2f,
  symbol: 0xb76a7ca1,
  // KoinDX periphery (router) and core (pair) contracts: from their ABIs on chain
  getPair: 0xefdc45c1,
  getAmountOut: 0x2184ef25,
  getAmountIn: 0x45378fcb,
  getTokens: 0x7d5b5ed7,
  getReserves: 0x6d0c5abf,
  // A Few Pools' pool contract: from its ABI on chain
  getPool: 0x5c137711,
  // Trade Koinos order book: from its ABI on chain
  getMarkets: 0xaf7aee93,
  getOrderbook: 0x453f3fab,
});

export class NodeError extends Error {
  constructor(message, { chain = false } = {}) {
    super(message);
    this.name = 'NodeError';
    this.chain = chain; // true: the chain itself refused (no point asking another node)
  }
}

// The only node methods this library sends: it reads, and never changes the chain.
export const READ_METHODS = Object.freeze(['chain.read_contract', 'chain.get_head_info']);

// A JSON-RPC caller with a time limit per call, trying the next node only when a node fails
// (never when the chain refuses). Returns call(method, params) -> result. Read calls only.
export function rpc(nodes, { timeoutMs = 10000, fetchFn = (...a) => globalThis.fetch(...a) } = {}) {
  const list = [].concat(nodes);
  if (!list.length) throw new TypeError('no node address');
  return async function call(method, params) {
    if (!READ_METHODS.includes(method)) throw new TypeError(`not a read call: ${method}`);
    let last;
    for (const node of list) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), timeoutMs);
      try {
        const res = await fetchFn(node, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
          signal: ctrl.signal,
        });
        if (!res.ok) throw new NodeError(`the node answered HTTP ${res.status}`);
        const body = await res.json();
        if (body && body.error) throw new NodeError(String(body.error.message || 'the chain refused the read').slice(0, 200), { chain: true });
        if (!body || typeof body !== 'object' || !('result' in body)) throw new NodeError('the node did not answer like a Koinos node');
        return body.result;
      } catch (e) {
        if (e instanceof NodeError && e.chain) throw e;
        last = e.name === 'AbortError' ? new NodeError(`the node did not answer within ${timeoutMs / 1000} seconds`) : e;
      } finally {
        clearTimeout(timer);
      }
    }
    throw last instanceof NodeError ? last : new NodeError(`no node answered (${String(last?.message || last).slice(0, 120)})`);
  };
}

export async function readContract(call, contract, entryPoint, args = '') {
  if (!isAddress(contract)) throw new TypeError('not a contract address');
  const result = await call('chain.read_contract', { contract_id: contract, entry_point: entryPoint, args });
  return fromBase64Url(result?.result);
}

export async function headHeight(call) {
  const info = await call('chain.get_head_info', {});
  const h = info?.head_topology?.height;
  if (typeof h !== 'string' || !/^[0-9]{1,20}$/.test(h)) throw new NodeError('the node gave no block height');
  return BigInt(h);
}

// ---- tokens ----

export async function tokenInfo(call, address) {
  const [d, s] = await Promise.all([readContract(call, address, ENTRY.decimals), readContract(call, address, ENTRY.symbol)]);
  const decimals = Number(fieldMap(d).uint(1));
  if (!Number.isInteger(decimals) || decimals > 18) throw new NodeError('the token gave an odd number of decimals');
  let symbol = '';
  try {
    symbol = fieldMap(s).string(1);
  } catch {
    symbol = '';
  }
  return { address, decimals, symbol: cleanSymbol(symbol) };
}

// Symbols come from anyone's contract: keep letters, digits and dots, at most 12.
export function cleanSymbol(text) {
  return String(text ?? '').replace(/[^A-Za-z0-9.]/g, '').slice(0, 12) || '?';
}

// ---- A Few Pools (constant product, 'fee-first', each pool has its own fee) ----

// One contract holds every pool; a pair is named with the smaller address (by bytes) first. No pool: null.
export async function readAfpPool(call, { contract, tokenA, tokenB }) {
  const x = base58Decode(tokenA);
  const y = base58Decode(tokenB);
  const at = x.findIndex((v, i) => v !== y[i]);
  const [first, second] = at >= 0 && x[at] > y[at] ? [tokenB, tokenA] : [tokenA, tokenB];
  const p = fieldMap(await readContract(call, contract, ENTRY.getPool, encode(addressField(1, first), addressField(2, second))));
  if (p.uint(1) !== 1n) return null;
  const a = p.address(2);
  const b = p.address(3);
  if (!((a === first && b === second) || (a === second && b === first))) {
    throw new AmmError('token', 'the A Few Pools pool reports different tokens than the ones asked for');
  }
  const feeBps = Number(p.uint(6));
  const ownerShareBps = Number(p.uint(7));
  if (feeBps >= 10000 || ownerShareBps > 10000) throw new NodeError('the pool gave an odd fee');
  return {
    id: `afp:${a}:${b}`, kind: 'cpmm', venue: 'afp', model: 'fee-first', feeBps, ownerShareBps, address: contract,
    tokenA: a, tokenB: b, reserveA: p.uint(4), reserveB: p.uint(5),
  };
}

// ---- KoinDX (constant product, 'uniswap-v2', 25 bps) ----

// names: how the periphery's get_pair spells some tokens (on mainnet KOIN is "koin", VHP "vhp").
export async function readKoindxPair(call, { periphery, tokenA, tokenB, names = {}, feeBps = 25 }) {
  const name = (t) => names[t] || t;
  const res = await readContract(call, periphery, ENTRY.getPair, encode(stringField(1, name(tokenA)), stringField(2, name(tokenB))));
  if (res.length === 0) return null; // no such pair
  const pair = fieldMap(res).address(1);
  const out = await readKoindxPairAt(call, pair, { feeBps });
  const { tokenA: a, tokenB: b } = out;
  if (!((a === tokenA && b === tokenB) || (a === tokenB && b === tokenA))) {
    throw new AmmError('token', 'the KoinDX pair reports different tokens than the ones asked for');
  }
  return out;
}

// The reserves of a KoinDX pair whose two tokens are already known (a pair's tokens never change, so a list of
// every pair, read once, says them): one read instead of two. reserves[i] belongs to tokens[i].
export async function readKoindxReserves(call, pair, tokens) {
  const r = fieldMap(await readContract(call, pair, ENTRY.getReserves));
  return { venue: 'koindx', address: pair, tokens: [...tokens], reserves: [r.uint(2), r.uint(3)] };
}

// A KoinDX pair contract whose address is already known (for example from a list of every pair):
// its two tokens and reserves, read from the pair itself.
export async function readKoindxPairAt(call, pair, { feeBps = 25 } = {}) {
  const [tokens, reserves] = await Promise.all([readContract(call, pair, ENTRY.getTokens), readContract(call, pair, ENTRY.getReserves)]);
  const t = fieldMap(tokens);
  const r = fieldMap(reserves);
  const a = t.address(1);
  const b = t.address(2);
  if (!a || !b) throw new AmmError('token', 'the KoinDX pair did not say which tokens it holds');
  return {
    id: `koindx:${pair}`,
    kind: 'cpmm',
    venue: 'koindx',
    model: 'uniswap-v2',
    feeBps,
    address: pair,
    tokenA: a,
    tokenB: b,
    reserveA: r.uint(2),
    reserveB: r.uint(3),
  };
}

// KoinDX's own math on chain (read-only), to check this library against it.
export async function koindxAmountOut(call, periphery, amountIn, reserveIn, reserveOut) {
  const res = await readContract(call, periphery, ENTRY.getAmountOut, encode(uintField(1, amountIn), uintField(2, reserveIn), uintField(3, reserveOut)));
  return fieldMap(res).uint(1);
}

// ---- Trade Koinos (order book) ----

export function decodeMarkets(bytes) {
  return fieldMap(bytes).list(1).map((m) => {
    const f = fieldMap(m);
    return {
      marketId: f.uint(1),
      base: f.address(2),
      quote: f.address(3),
      minBaseAmount: f.uint(4),
      lastPrice: f.uint(5),
    };
  });
}

export function decodeOrderbook(bytes) {
  const f = fieldMap(bytes);
  const order = (o) => {
    const x = fieldMap(o);
    return { id: String(x.uint(1)), marketId: x.uint(2), price: x.uint(4), remaining: x.uint(6) };
  };
  // An order id appears once: a node answer that repeats one is cut to its first copy.
  const seen = new Set();
  const once = (o) => {
    if (seen.has(o.id)) return false;
    seen.add(o.id);
    return true;
  };
  return { bids: f.list(1).map(order).filter(once), asks: f.list(2).map(order).filter(once) };
}

export async function readMarkets(call, contract) {
  return decodeMarkets(await readContract(call, contract, ENTRY.getMarkets));
}

export async function readBook(call, { contract, market, depth = 50, priceScale = 100000000n }) {
  const book = decodeOrderbook(await readContract(call, contract, ENTRY.getOrderbook, encode(uintField(1, market.marketId), uintField(2, depth))));
  const mine = (o) => o.marketId === 0n || o.marketId === market.marketId;
  return {
    id: `tradekoinos:${market.marketId}`,
    kind: 'orderbook',
    venue: 'tradekoinos',
    address: contract,
    marketId: market.marketId,
    base: market.base,
    quote: market.quote,
    priceScale,
    minBaseAmount: market.minBaseAmount,
    asks: book.asks.filter(mine),
    bids: book.bids.filter(mine),
    exact: false,
  };
}

// ---- KCS-4 balance (used by the tests to check what a swap really paid) ----

export async function balanceOf(call, token, owner) {
  return fieldMap(await readContract(call, token, ENTRY.balanceOf, encode(addressField(1, owner)))).uint(1);
}
