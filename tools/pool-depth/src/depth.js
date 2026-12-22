// Pool depth board: how much KOIN sits in every KOIN pool on A Few Pools and KoinDX, and a warning when a pool
// suddenly loses a big part of it (like the KOIN/vUSDT drain on 2-3 Dec 2026).
//
// Which pools: A Few Pools' pool contract holds one pool per pair, so every token on this site's verified
// token list is tried against KOIN (get_pool). KoinDX has one contract per pair: its main pairs, plus every
// KOINDX-LP entry of the token list (each is a pair), keeping those that hold KOIN.
//
// History: a scheduled GitHub Actions job (pages.yml) reads the pools every hour, adds one short entry
// to history.json and publishes it with the website; the next run reads the published file back. No server,
// no database. A drop is a pool now holding at least 30% less KOIN than its highest in the last 24 hours,
// counted only for pools that held at least 1,000 KOIN, and only for pools that were read now.
//
// READ ONLY. Only chain.read_contract is called, through the wallet scanner's read-only rpc. Message layouts
// are written in by hand. No koilib, no dependencies: runs in Node 22+ and in the browser.

import { argsBase64, encodeMessage, MAINNET_CHAIN_ID, readChainId, rpc } from '../../wallet-scanner/src/scanner.js';
import { addressBytes, base58Encode, base64ToBytes, decodeFields, mapLimit } from '../../upgrade-transparency/src/upgrades.js';
import { ENTRY, afpOrder } from '../../liquidity-positions/src/positions.js';
import { AFP_POOL_CONTRACT } from '../../twap-price/src/sources.js';

export { MAINNET_CHAIN_ID, readChainId };

export const LATEST_FORMAT = 'koinos-pool-depth/1';
export const HISTORY_FORMAT = 'koinos-pool-depth-history/1';
export const KOIN = '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK';

export const MAINNET = Object.freeze({
  koin: KOIN,
  afp: AFP_POOL_CONTRACT,
  // KoinDX's main KOIN pairs (its periphery's get_pair, 2026-12-05): VHP, vUSDT, vUSDC, vETH.
  koindxPairs: Object.freeze([
    '1NqLghiFRwkXZR7NBFHHiCJkF5gLHyJap1',
    '1E8AjPZxKLJGFouXtNNkPcYxAgsTh4AUTN',
    '19ygpmxRiM9zU7yiVc9wnbtHEK4Aa6s2gL',
    '1PWto4ZxqG9HMiBLzesRUiBULuzosKexsg',
  ]),
});

export const RULES = Object.freeze({
  dropPct: 30, // warn when a pool holds this much less KOIN than its high in the window
  windowMs: 24 * 3600_000,
  minKoin: 1000, // only for pools that held at least this much KOIN (smaller ones move a lot on one trade)
  keepMs: 14 * 24 * 3600_000,
  maxEntries: 800,
  maxPools: 300,
});

const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const POOL_ID = /^(afp|koindx):1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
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

/** Whole KOIN (rounded down) from base units. */
export const wholeKoin = (raw) => Number(raw / 100_000_000n);

/**
 * The pools to read, from a verified token list (site/token-list/mainnet.json): A Few Pools tokens to try
 * against KOIN, and KoinDX pairs (the main ones first, then the list's KOINDX-LP entries).
 */
export function candidates(tokenList, { koin = KOIN, koindxPairs = MAINNET.koindxPairs } = {}) {
  const tokens = Array.isArray(tokenList?.tokens) ? tokenList.tokens : Array.isArray(tokenList) ? tokenList : [];
  const afpTokens = [];
  const pairs = [...koindxPairs];
  const symbols = { [koin]: 'KOIN' };
  for (const t of tokens) {
    if (!t || typeof t.address !== 'string' || !ADDRESS.test(t.address) || t.address === koin) continue;
    if (t.symbol === 'KOINDX-LP') {
      if (!pairs.includes(t.address)) pairs.push(t.address);
      continue;
    }
    if (!afpTokens.includes(t.address)) afpTokens.push(t.address);
    symbols[t.address] = cleanSymbol(t.symbol);
  }
  return { afpTokens, koindxPairs: pairs, symbols };
}

/** Symbols come from anyone's contract: letters, digits and dots only, at most 12. */
export function cleanSymbol(text) {
  return String(text ?? '').replace(/[^A-Za-z0-9.]/g, '').slice(0, 12) || '?';
}

/** A Few Pools' KOIN/token pool, or null if there is none. */
export async function readAfpPool(url, { afp, koin, token }, options = {}) {
  const [a, b] = await afpOrder(koin, token);
  const f = await read(url, afp, ENTRY.getPool, encodeMessage([[1, await addressBytes(a)], [2, await addressBytes(b)]]), options);
  if (num(f, 1) !== 1n) return null;
  const [ta, tb] = [addr(f, 2), addr(f, 3)];
  if (!((ta === koin && tb === token) || (ta === token && tb === koin))) throw new Error('the pool reports other tokens');
  const [k, o] = ta === koin ? [num(f, 4), num(f, 5)] : [num(f, 5), num(f, 4)];
  return { id: `afp:${token}`, venue: 'afp', contract: afp, token, koin: k, other: o };
}

/** A KoinDX pair, or null if it holds no KOIN. */
export async function readKoindxPool(url, { pair, koin }, options = {}) {
  const [t, r] = await Promise.all([
    read(url, pair, ENTRY.getTokens, new Uint8Array(0), options),
    read(url, pair, ENTRY.getReserves, new Uint8Array(0), options),
  ]);
  const [t0, t1] = [addr(t, 1), addr(t, 2)];
  if (!t0 || !t1) throw new Error('the pair did not name its tokens');
  if (t0 !== koin && t1 !== koin) return null;
  const token = t0 === koin ? t1 : t0;
  const [k, o] = t0 === koin ? [num(r, 2), num(r, 3)] : [num(r, 3), num(r, 2)];
  return { id: `koindx:${pair}`, venue: 'koindx', contract: pair, token, koin: k, other: o };
}

/**
 * Reads every candidate pool. Returns { pools (A Few Pools first, then most KOIN first), problems: [text] }.
 * A pool that can not be read is named in problems and left out; it never stops the others.
 */
export async function readDepth({ url, koin = KOIN, afp = MAINNET.afp, afpTokens = [], koindxPairs = [], fetchFn = globalThis.fetch, timeoutMs = 15_000, limit = 6, onProgress } = {}) {
  const options = { fetchFn, timeoutMs };
  const jobs = [
    ...(afp ? afpTokens.map((token) => ({ kind: 'afp', key: token })) : []),
    ...koindxPairs.map((pair) => ({ kind: 'koindx', key: pair })),
  ];
  const problems = [];
  let done = 0;
  const found = await mapLimit(jobs, limit, async (job) => {
    try {
      return job.kind === 'afp'
        ? await readAfpPool(url, { afp, koin, token: job.key }, options)
        : await readKoindxPool(url, { pair: job.key, koin }, options);
    } catch (e) {
      problems.push(`${job.kind === 'afp' ? 'A Few Pools pool with' : 'KoinDX pair'} ${job.key}: ${String(e?.message ?? e).slice(0, 120)}`);
      return null;
    } finally {
      done += 1;
      onProgress?.({ done, total: jobs.length });
    }
  });
  const pools = found.filter((p) => p && p.koin > 0n);
  pools.sort((a, b) => (a.venue === b.venue ? (b.koin > a.koin ? 1 : b.koin < a.koin ? -1 : 0) : a.venue === 'afp' ? -1 : 1));
  return { pools, problems };
}

// ---- history ----

export function emptyHistory() {
  return { format: HISTORY_FORMAT, entries: [] };
}

/** Reads a history file that came over the network. Anything not exactly in the expected shape is dropped. */
export function parseHistory(data) {
  const out = emptyHistory();
  if (!data || typeof data !== 'object' || data.format !== HISTORY_FORMAT || !Array.isArray(data.entries)) return out;
  for (const e of data.entries.slice(-RULES.maxEntries)) {
    if (!e || typeof e !== 'object' || !Number.isSafeInteger(e.t) || e.t <= 0 || !e.k || typeof e.k !== 'object' || Array.isArray(e.k)) continue;
    const k = {};
    for (const [id, v] of Object.entries(e.k).slice(0, RULES.maxPools)) if (POOL_ID.test(id) && Number.isSafeInteger(v) && v >= 0) k[id] = v;
    out.entries.push({ t: e.t, k });
  }
  out.entries.sort((a, b) => a.t - b.t);
  return out;
}

/** One history entry: whole KOIN in each pool. */
export function historyEntry(t, pools) {
  return { t, k: Object.fromEntries(pools.slice(0, RULES.maxPools).map((p) => [p.id, wholeKoin(p.koin)])) };
}

/** Adds an entry, keeping two weeks. */
export function appendHistory(history, entry) {
  const entries = [...history.entries, entry].filter((e) => entry.t - e.t <= RULES.keepMs).slice(-RULES.maxEntries);
  return { format: HISTORY_FORMAT, entries };
}

/**
 * Pools that lost a big part of their KOIN: [{ id, high, now, pct }] (whole KOIN; pct = how much was lost).
 * high = the most KOIN the pool held in the window before `t`.
 */
export function findDrops(history, pools, t, rules = RULES) {
  const drops = [];
  for (const p of pools) {
    let high = 0;
    for (const e of history.entries) if (e.t < t && t - e.t <= rules.windowMs && (e.k[p.id] ?? 0) > high) high = e.k[p.id];
    const now = wholeKoin(p.koin);
    if (high < rules.minKoin) continue;
    if ((high - now) * 100 < rules.dropPct * high) continue; // exact, no rounding at the line
    drops.push({ id: p.id, high, now, pct: Math.floor(((high - now) / high) * 100) });
  }
  return drops;
}

/** The KOIN change of each pool over the window: { id: { from, to, ms } } (from = the oldest entry in it, read ms before t). */
export function changes(history, pools, t, rules = RULES) {
  const out = {};
  const old = history.entries.find((e) => e.t < t && t - e.t <= rules.windowMs);
  for (const p of pools) if (old && old.k[p.id] !== undefined) out[p.id] = { from: old.k[p.id], to: wholeKoin(p.koin), ms: t - old.t };
  return out;
}

/**
 * The one-line answer on top of the page: { level: 'unsure' | 'good' | 'unknown', text }.
 * "Good" needs proof: a recent check, every pool read, and each one's KOIN known from most of a day ago.
 */
export function verdict({ pools, drops, changes: ch, unread = 0, checkedAt, now }) {
  if (drops.length) return { level: 'unsure', text: `Look before you swap: ${drops.length === 1 ? 'a pool' : `${drops.length} pools`} lost a lot of KOIN.` };
  if (now - checkedAt > 3 * 3600_000) return { level: 'unknown', text: 'These numbers are old. Press Check now before you trust them.' };
  if (unread > 0) return { level: 'unknown', text: `${unread} pool${unread === 1 ? '' : 's'} could not be read, so this is not the whole picture.` };
  const known = pools.filter((p) => ch[p.id]?.ms >= 18 * 3600_000).length;
  if (!pools.length || known < pools.length) return { level: 'unknown', text: 'Here is what the pools hold now. There is not enough history yet to say what changed in a day.' };
  return { level: 'good', text: 'No pool lost a big part of its KOIN in the last day.' };
}

// ---- the published file ----

/** latest.json for the site: pools with plain numbers (KOIN whole, the other side in base units as text). */
export function latestFile({ t, pools, problems, drops, symbols = {} }) {
  return {
    format: LATEST_FORMAT,
    checkedAt: t,
    pools: pools.map((p) => ({ id: p.id, venue: p.venue, contract: p.contract, token: p.token, symbol: symbols[p.token] ?? null, koin: wholeKoin(p.koin), other: p.other.toString() })),
    drops,
    problems: problems.slice(0, 50),
  };
}

/** Reads a latest.json that came over the network; anything off is dropped. */
export function parseLatest(data) {
  if (!data || typeof data !== 'object' || data.format !== LATEST_FORMAT || !Number.isSafeInteger(data.checkedAt) || !Array.isArray(data.pools)) return null;
  const pools = [];
  for (const p of data.pools.slice(0, RULES.maxPools)) {
    if (!p || !POOL_ID.test(p.id) || !['afp', 'koindx'].includes(p.venue) || !p.id.startsWith(`${p.venue}:`)) continue;
    if (!ADDRESS.test(p.contract) || !ADDRESS.test(p.token) || !Number.isSafeInteger(p.koin) || p.koin < 0 || !/^\d{1,20}$/.test(p.other)) continue;
    pools.push({ id: p.id, venue: p.venue, contract: p.contract, token: p.token, symbol: p.symbol === null ? null : cleanSymbol(p.symbol), koin: p.koin, other: p.other });
  }
  const drops = (Array.isArray(data.drops) ? data.drops : [])
    .filter((d) => d && POOL_ID.test(d.id) && [d.high, d.now, d.pct].every((n) => Number.isSafeInteger(n) && n >= 0))
    .map((d) => ({ id: d.id, high: d.high, now: d.now, pct: d.pct }));
  // How many pools the check could not read, plus any entry dropped just now: nobody may call those healthy.
  const unread = (Array.isArray(data.problems) ? data.problems.length : 0) + (data.pools.length - pools.length);
  return { checkedAt: data.checkedAt, pools, drops, unread };
}

// ---- plain words ----

export const formatKoin = (n) => `${Math.round(n).toLocaleString('en-US')} KOIN`;
export const short = (a) => `${a.slice(0, 5)}…${a.slice(-4)}`;
export const VENUE = Object.freeze({ afp: 'A Few Pools', koindx: 'KoinDX' });

/** "KOIN / UP" for a pool, with the symbol if known, else a short address. */
export function poolName(pool, symbols = {}) {
  return `KOIN / ${pool.symbol ?? symbols[pool.token] ?? short(pool.token)}`;
}

export function describeDrop(drop, pool, symbols = {}) {
  const name = pool ? `${poolName(pool, symbols)} on ${VENUE[pool.venue]}` : drop.id;
  return `${name} lost ${drop.pct}% of its KOIN: from ${formatKoin(drop.high)} to ${formatKoin(drop.now)} in the last 24 hours.`;
}

/**
 * About how much KOIN a pool pays out for a sale that moves its price down by `pct` percent (whole KOIN, rounded
 * down; swap fees left out). A constant-product pool's price is koin / other; selling the token until the price is
 * (1 - pct/100) of now leaves koin * sqrt(1 - pct/100) in the pool. koin: whole KOIN (a number).
 */
export function sellBeforeDrop(koin, pct = 5) {
  if (!Number.isFinite(koin) || koin <= 0 || !(pct > 0 && pct < 100)) return 0;
  return Math.floor(koin * (1 - Math.sqrt(1 - pct / 100)));
}

/** Pools to show: name filter (symbol, token or contract, any case) and order ('koin' biggest first, or 'name'). */
export function arrangePools(pools, { filter = '', order = 'koin' } = {}) {
  const q = String(filter).trim().toLowerCase();
  const shown = q ? pools.filter((p) => [p.symbol, p.token, p.contract].some((v) => String(v ?? '').toLowerCase().includes(q))) : [...pools];
  return order === 'name'
    ? shown.sort((a, b) => String(a.symbol ?? a.token).localeCompare(String(b.symbol ?? b.token)))
    : shown.sort((a, b) => b.koin - a.koin);
}
