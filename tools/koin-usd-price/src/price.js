// KOIN price: one fair number from the KOIN/stablecoin pools on A Few Pools and KoinDX,
// each pool counted by the money in it (a weighted median), skipping pools with too little money in them
// (thin or drained) and pools far from the others. It says which pools fed the price, and why any were left out.
//
// The pools give KOIN's price in vUSDT and vUSDC (`price`). That is a dollar price only while those two can be turned
// back into USDT and USDC: `dollars` is the same number then, and null when it can't be trusted (dollars.js says why).
// Pools read (mainnet): A Few Pools KOIN/vUSDT and KOIN/vUSDC (its pool contract's get_pool), KoinDX
// KOIN/vUSDT and KOIN/vUSDC (each pair's get_tokens and get_reserves). The rules (floor, 15% outlier, thin)
// are the fair price tool's aggregate() (tools/twap-price/src/aggregate.js).
//
// READ ONLY. Nothing is signed or sent, and no key is used. Only chain.get_chain_id and chain.read_contract
// are called, through the wallet scanner's read-only rpc. Message layouts are written in by hand. No
// koilib, no dependencies: runs in Node 22+ and in the browser.

import { argsBase64, encodeMessage, MAINNET_CHAIN_ID, readChainId, rpc } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields, mapLimit } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY, afpOrder } from '../../liquidity-positions/src/positions.js';
import { aggregate, DEFAULTS } from '../../twap-price/src/aggregate.js';
import { AFP_POOL_CONTRACT } from '../../twap-price/src/sources.js';
import { DOLLARS_OK, inDollars } from './dollars.js';

export { MAINNET_CHAIN_ID, readChainId, DEFAULTS };

export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';
export const VUSDT = '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh';
export const VUSDC = '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj';

// The pools, A Few Pools first. KoinDX pair addresses from its periphery's get_pair (2026-12-05).
export const MAINNET = Object.freeze({
  koin: KOIN,
  pools: Object.freeze([
    Object.freeze({ id: 'afp-koin-vusdt', venue: 'afp', label: 'A Few Pools KOIN/vUSDT', contract: AFP_POOL_CONTRACT, stable: VUSDT }),
    Object.freeze({ id: 'afp-koin-vusdc', venue: 'afp', label: 'A Few Pools KOIN/vUSDC', contract: AFP_POOL_CONTRACT, stable: VUSDC }),
    Object.freeze({ id: 'koindx-koin-vusdt', venue: 'koindx', label: 'KoinDX KOIN/vUSDT', contract: '1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN', stable: VUSDT }),
    Object.freeze({ id: 'koindx-koin-vusdc', venue: 'koindx', label: 'KoinDX KOIN/vUSDC', contract: '19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL', stable: VUSDC }),
  ]),
});

const U64 = 2n ** 64n - 1n;
function num(f, n) {
  const v = f[n]?.[f[n].length - 1];
  if (v === undefined) return 0n;
  if (typeof v !== 'bigint' || v > U64) throw new Error('bad number in the node\'s answer');
  return v;
}
function addr(f, n) {
  const v = f[n]?.[f[n].length - 1];
  return v instanceof Uint8Array && v.length === 25 ? base58Encode(v) : null;
}
async function read(url, contract, entry, args, options) {
  const result = await rpc(url, 'chain.read_contract', { contract_id: contract, entry_point: entry, args: argsBase64(args) }, options);
  return decodeFields(base64ToBytes(result.result ?? ''));
}

/** A pool's KOIN and stablecoin reserves: { koin, stable } (raw units; both tokens have 8 decimals). */
export async function readReserves(url, pool, { koin = KOIN, ...options } = {}) {
  if (pool.venue === 'afp') {
    const [a, b] = await afpOrder(koin, pool.stable);
    const f = await read(url, pool.contract, ENTRY.getPool, encodeMessage([[1, await addressBytes(a)], [2, await addressBytes(b)]]), options);
    if (num(f, 1) !== 1n) throw new Error('this pool does not exist');
    const [ta, tb] = [addr(f, 2), addr(f, 3)];
    if (!((ta === koin && tb === pool.stable) || (ta === pool.stable && tb === koin))) throw new Error('the pool reports other tokens');
    return ta === koin ? { koin: num(f, 4), stable: num(f, 5) } : { koin: num(f, 5), stable: num(f, 4) };
  }
  const [t, r] = await Promise.all([
    read(url, pool.contract, ENTRY.getTokens, new Uint8Array(0), options),
    read(url, pool.contract, ENTRY.getReserves, new Uint8Array(0), options),
  ]);
  const [t0, t1] = [addr(t, 1), addr(t, 2)];
  const stable = pool.stable ?? (t0 === koin ? t1 : t0); // a test pair with no stablecoin given: the other token
  if (!((t0 === koin && t1 === stable) || (t0 === stable && t1 === koin))) throw new Error('the pair reports other tokens');
  return t0 === koin ? { koin: num(r, 2), stable: num(r, 3) } : { koin: num(r, 3), stable: num(r, 2) };
}

/**
 * The pools to read on a test chain: test copies of an A Few Pools style pool contract (one pool per stablecoin)
 * and KoinDX style pair contracts (KOIN and one stablecoin each). A Few Pools first, like on mainnet.
 */
export function testPools({ afp = null, stables = [], pairs = [] } = {}) {
  const list = [];
  stables.forEach((stable, i) => {
    if (afp) list.push({ id: `afp-${i + 1}`, venue: 'afp', label: `A Few Pools style pool ${i + 1}`, contract: afp, stable });
  });
  pairs.forEach((contract, i) => list.push({ id: `koindx-${i + 1}`, venue: 'koindx', label: `KoinDX style pair ${i + 1}`, contract, stable: null }));
  return list;
}

/**
 * Pool reserves -> the fair price. rows: [{ id, label, venue, koin, stable } | { id, label, venue, error }].
 * Returns { price (vUSDT or vUSDC per KOIN) | null, dollars (the same in US dollars, or null when the two coins
 * can't be counted as $1: use this one to show dollars), thin, weight (coins counted, both sides of the pools),
 * sources: [{ id, label, venue, price, weight, used, why }] } in the order given.
 */
export function fairPrice(rows, { dollarsOk = DOLLARS_OK, ...options } = {}) {
  const good = rows.filter((r) => !r.error && r.koin > 0n && r.stable > 0n);
  const agg = aggregate(good.map((r) => ({
    id: r.id,
    label: r.label,
    price: Number(r.stable) / Number(r.koin),
    weight: (2 * Number(r.stable)) / 1e8, // both sides of the pool, in the stablecoin
  })), options);
  const sources = rows.map((r) => {
    const base = { id: r.id, label: r.label, venue: r.venue };
    if (r.error) return { ...base, price: null, weight: 0, used: false, why: `could not be read (${r.error})` };
    const s = agg?.sources.find((x) => x.id === r.id);
    if (!s) return { ...base, price: null, weight: 0, used: false, why: 'the pool is empty' };
    return { ...base, price: s.price, weight: s.weight, used: s.used, why: s.why };
  });
  return { price: agg?.price ?? null, dollars: inDollars(agg?.price, dollarsOk), thin: agg ? agg.thin : true, weight: agg?.weight ?? 0, sources };
}

/** Reads each pool, then works out the fair price. */
export async function readKoinUsd({ url, pools = MAINNET.pools, koin = MAINNET.koin, fetchFn = globalThis.fetch, timeoutMs = 15_000, ...options } = {}) {
  const rows = await mapLimit(pools, 4, async (p) => {
    try {
      return { id: p.id, label: p.label, venue: p.venue, ...(await readReserves(url, p, { koin, fetchFn, timeoutMs })) };
    } catch (e) {
      return { id: p.id, label: p.label, venue: p.venue, error: String(e?.message ?? e).slice(0, 120) };
    }
  });
  return fairPrice(rows, options);
}

// ---- plain words ----

export function formatUsd(n, digits = 4) {
  if (n === null || n === undefined || !Number.isFinite(n) || n <= 0) return '–';
  return n >= 1 ? `$${n.toFixed(2)}` : `$${Number(n.toPrecision(digits))}`;
}
export const formatDollars = (n) => (Number.isFinite(n) ? `$${Math.round(n).toLocaleString('en-US')}` : '–');

/** A price in the pools' own coin, for when it is not a dollar price: "0.01546". */
export const formatStable = (n, digits = 4) => (n > 0 && Number.isFinite(n) ? String(n >= 1 ? n.toFixed(2) : Number(n.toPrecision(digits))) : '–');
export const formatCount = (n) => (Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '–');

/** One line per pool, in the order given (A Few Pools first). In dollars only when the result is. */
export function describeSources(result) {
  const inUsd = result.dollars !== null;
  return result.sources.map((s) => ({
    label: s.label,
    used: s.used,
    text: s.price === null
      ? `Left out: ${s.why}.`
      : `${inUsd ? `${formatUsd(s.price)} per KOIN, ${formatDollars(s.weight)} in the pool` : `${formatStable(s.price)} per KOIN, about ${formatCount(s.weight)} in the pool`}.${s.used ? ' Counted.' : ` Left out: ${s.why}.`}`,
  }));
}
