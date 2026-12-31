// Top tokens this week (item 93), as a ticker board (Carl, 2026-12-11: "a big ticker board with all the tokens
// sortable"): every token with a KOIN pool on A Few Pools or KoinDX, its price in KOIN and dollars, how much KOIN is
// in its pools, and how its price moved this week.
//
// Now: read live from the chain in the browser (the pool depth tool's reads, the KOIN price tool's dollar price).
// This week: snapshots.json, a small file of past prices that `npm run top-tokens` adds to (READ ONLY, run by hand
// or by Carl's PC job runner, never by GitHub Actions). Without it, the week column says so and the board still works.
// No charts of our own: each token links to KoinFlow for charts and to A Few Pools to swap.
//
// Pure functions here (no network): rows, snapshots, changes, sorting. Runs in Node.js 22+ and in the browser.

import { cleanSymbol, KOIN } from '../../pool-depth/src/depth.js';

export const SNAPSHOT_FORMAT = 'koinos-top-tokens-snapshots/1';
export const RULES = Object.freeze({
  keepMs: 15 * 24 * 3600_000, // snapshots older than this are dropped
  maxSnapshots: 400,
  weekMs: 7 * 24 * 3600_000,
  weekSlackMs: 36 * 3600_000, // a snapshot 5.5 to 8.5 days old counts as "a week ago"
  thinKoin: 1000, // pools with less KOIN than this move a lot on one trade: marked thin
});
const ADDRESS = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;
const SORTS = ['symbol', 'price', 'usd', 'depth', 'week', 'pools'];

/** Decimals of each token from the token list (8 when the list does not say). */
export function decimalsOf(tokenList) {
  const out = {};
  for (const t of tokenList?.tokens ?? []) {
    if (ADDRESS.test(String(t?.address)) && Number.isInteger(t.decimals) && t.decimals >= 0 && t.decimals <= 18) out[t.address] = t.decimals;
  }
  return out;
}

/**
 * One row per token from the pools read now (readDepth's pools): price in KOIN (its deepest KOIN pool's, so a small
 * forgotten pool never bends it), KOIN in all its pools, where it trades. koinUsd: dollars per KOIN, or null.
 */
export function boardRows(pools, { symbols = {}, decimals = {}, koinUsd = null, koin = KOIN } = {}) {
  const by = new Map();
  for (const p of pools ?? []) {
    if (!p || p.token === koin || typeof p.koin !== 'bigint' || typeof p.other !== 'bigint' || p.koin <= 0n || p.other <= 0n) continue;
    const r = by.get(p.token) ?? { token: p.token, symbol: cleanSymbol(symbols[p.token]), koinRaw: 0n, main: null, venues: [] };
    r.koinRaw += p.koin;
    if (!r.main || p.koin > r.main.koin) r.main = p;
    if (!r.venues.includes(p.venue)) r.venues.push(p.venue);
    by.set(p.token, r);
  }
  return [...by.values()].map((r) => {
    const dec = decimals[r.token] ?? 8;
    const depth = Number(r.koinRaw) / 1e8;
    const mainKoin = Number(r.main.koin) / 1e8;
    const price = mainKoin / (Number(r.main.other) / 10 ** dec);
    return {
      token: r.token, symbol: r.symbol, price, usd: Number.isFinite(koinUsd) ? price * koinUsd : null, depth,
      pools: r.venues.length, venues: r.venues, from: r.main.venue, thin: mainKoin < RULES.thinKoin, week: null,
    };
  });
}

/** A snapshot of the board for the file: { t, prices: { token: KOIN price }, depth: { token: KOIN }, from: { token: venue } }. */
export function snapshotOf(rows, t) {
  const prices = {};
  const depth = {};
  const from = {}; // whose pool each price came from
  for (const r of rows) {
    if (!Number.isFinite(r.price) || r.price <= 0) continue;
    prices[r.token] = Number(r.price.toPrecision(8));
    depth[r.token] = Math.round(r.depth);
    from[r.token] = r.from;
  }
  return { t, prices, depth, from };
}

export function emptySnapshots() {
  return { format: SNAPSHOT_FORMAT, snapshots: [] };
}

/** A snapshots file, checked: bad entries are dropped, never trusted. */
export function parseSnapshots(data) {
  if (data?.format !== SNAPSHOT_FORMAT || !Array.isArray(data.snapshots)) return emptySnapshots();
  const snapshots = [];
  for (const s of data.snapshots.slice(-RULES.maxSnapshots)) {
    if (!Number.isFinite(s?.t) || typeof s.prices !== 'object' || s.prices === null) continue;
    const prices = {};
    for (const [k, v] of Object.entries(s.prices)) if (ADDRESS.test(k) && Number.isFinite(v) && v > 0) prices[k] = v;
    const depth = {};
    for (const [k, v] of Object.entries(s.depth ?? {})) if (ADDRESS.test(k) && Number.isFinite(v) && v >= 0) depth[k] = v;
    const from = {};
    for (const [k, v] of Object.entries(s.from ?? {})) if (ADDRESS.test(k) && ['afp', 'koindx'].includes(v)) from[k] = v;
    snapshots.push({ t: s.t, prices, depth, from });
  }
  snapshots.sort((a, b) => a.t - b.t);
  return { format: SNAPSHOT_FORMAT, snapshots };
}

/** Adds a snapshot and drops old ones. */
export function addSnapshot(file, snap, rules = RULES) {
  const all = [...parseSnapshots(file).snapshots.filter((s) => s.t < snap.t), snap].filter((s) => s.t >= snap.t - rules.keepMs);
  return { format: SNAPSHOT_FORMAT, snapshots: all.slice(-rules.maxSnapshots) };
}

/** The snapshot closest to a week before `now`, within the slack, or null. */
export function weekAgo(file, now, rules = RULES) {
  let best = null;
  for (const s of parseSnapshots(file).snapshots) {
    const off = Math.abs(now - rules.weekMs - s.t);
    if (off <= rules.weekSlackMs && (!best || off < Math.abs(now - rules.weekMs - best.t))) best = s;
  }
  return best;
}

/**
 * While no price from about a week ago is saved yet: when the "This week" column should fill in (ms), from the
 * oldest saved price (walk-through, 2026-12-16: the column was just empty). null when there is a week already, or
 * when nothing is saved yet (then nobody can say when).
 */
export function weekReadyAt(file, now, rules = RULES) {
  if (weekAgo(file, now, rules)) return null;
  const snaps = parseSnapshots(file).snapshots;
  if (!snaps.length) return null;
  const ready = snaps[0].t + rules.weekMs - rules.weekSlackMs;
  // Every saved price is too old to be "a week ago" (the saving job stopped): nobody can say when.
  if (now > snaps[snaps.length - 1].t + rules.weekMs + rules.weekSlackMs) return null;
  return Math.max(now, ready);
}

/** True when prices were saved, but the newest one is too old to ever give a week (the saving job stopped). */
export function snapshotsStale(file, now, rules = RULES) {
  const snaps = parseSnapshots(file).snapshots;
  return snaps.length > 0 && now > snaps[snaps.length - 1].t + rules.weekMs + rules.weekSlackMs;
}

/** The "This week" note under the board, in plain words. */
export function weekNote({ since, readyAt, saved, stale = false }) {
  if (since) return `This week = since ${new Date(since).toLocaleString()}. Biggest movers leave out thin pools.`;
  const day = (t) => new Date(t).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  if (stale) return 'This week: the saved prices are out of date (no new price was saved for over a week), so that column is left out. The rest of the board is live now.';
  if (readyAt) return `Collecting prices: the This week column appears about ${day(readyAt)}, once a week of saved prices exists. The rest of the board is live now.`;
  return saved
    ? 'Collecting prices: the This week column appears once a week of saved prices exists. The rest of the board is live now.'
    : 'Collecting prices: no prices are saved yet. The This week column appears a week after the first one. The rest of the board is live now.';
}

/**
 * Rows with week = price change in percent since a week ago. null when that token had no price then, or when the two
 * prices come from different pools (one did not load, or another became the deepest): that is not a price move.
 */
export function withWeek(rows, file, now) {
  const then = weekAgo(file, now);
  return {
    since: then?.t ?? null,
    rows: rows.map((r) => {
      const was = then?.from[r.token];
      const samePool = was ? was === r.from : r.pools === 1; // files from before 2026-12-22 do not name the pool
      const old = samePool ? then?.prices[r.token] : null;
      return { ...r, week: old ? ((r.price - old) / old) * 100 : null };
    }),
  };
}

/** Sorted copy. key: symbol, price, usd, depth, week or pools; rows with no value go last. */
export function sortRows(rows, key = 'depth', dir = 'desc') {
  if (!SORTS.includes(key)) key = 'depth';
  const sign = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const [x, y] = [a[key], b[key]];
    const xn = x === null || x === undefined || (typeof x === 'number' && !Number.isFinite(x));
    const yn = y === null || y === undefined || (typeof y === 'number' && !Number.isFinite(y));
    if (xn || yn) return xn === yn ? a.symbol.localeCompare(b.symbol) : xn ? 1 : -1;
    const c = key === 'symbol' ? String(x).localeCompare(String(y)) : x - y;
    return c * sign || a.symbol.localeCompare(b.symbol);
  });
}

/** The week's biggest movers, up and down: tokens with enough KOIN in their pools only (thin ones move on one trade). */
export function movers(rows, n = 3) {
  const solid = rows.filter((r) => Number.isFinite(r.week) && !r.thin);
  const up = sortRows(solid.filter((r) => r.week > 0), 'week', 'desc').slice(0, n);
  const down = sortRows(solid.filter((r) => r.week < 0), 'week', 'asc').slice(0, n);
  return { up, down };
}

/** Rows that match a search (symbol or address), case ignored. */
export function filterRows(rows, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return rows;
  return rows.filter((r) => r.symbol.toLowerCase().includes(q) || r.token.toLowerCase() === q);
}

/** A price in plain digits: enough significant digits for tiny prices, no exponent. */
export function formatPrice(n) {
  if (!Number.isFinite(n)) return '–';
  if (n >= 1000) return Math.round(n).toLocaleString('en-US');
  if (n >= 1) return n.toFixed(4).replace(/\.?0+$/, '');
  if (n === 0) return '0';
  const digits = Math.min(12, Math.max(4, -Math.floor(Math.log10(n)) + 3));
  return n.toFixed(digits).replace(/\.?0+$/, '');
}

/** A dollar price people can read: a tiny one says "under $0.0001" instead of a row of zeros. */
export function formatUsdPrice(n) {
  if (!Number.isFinite(n)) return '–';
  return n > 0 && n < 0.0001 ? 'under $0.0001' : `$${formatPrice(n)}`;
}

/** "+12.3%" / "−4.0%" / "–". */
export function formatChange(pct) {
  if (!Number.isFinite(pct)) return '–';
  const s = `${Math.abs(pct) >= 100 ? Math.round(Math.abs(pct)) : Math.abs(pct).toFixed(1)}%`;
  return pct > 0 ? `+${s}` : pct < 0 ? `−${s}` : s;
}

/** Links for a token: charts on KoinFlow (no charts of our own), its report card here. Swaps: viewer.js afpSwap. */
export function tokenLinks(row) {
  const enc = encodeURIComponent;
  return {
    chart: `https://koinflow.netlify.app/trade/${enc(row.symbol)}-KOIN`,
    card: `../token-report-card/?token=${enc(row.token)}`,
  };
}

// Upgrade pass (2026-12-11): starred tokens, kept in this browser only (token addresses, nothing else).
export const STAR_KEY = 'koinos-tools.top-tokens.stars';
const TOKEN = /^1[1-9A-HJ-NP-Za-km-z]{25,34}$/;

/** The saved stars (text from storage) -> a Set of token addresses; anything else is dropped. */
export function readStars(text) {
  try {
    const list = JSON.parse(text ?? '[]');
    return new Set(Array.isArray(list) ? list.filter((a) => TOKEN.test(String(a))).slice(0, 200) : []);
  } catch {
    return new Set();
  }
}
export const writeStars = (stars) => JSON.stringify([...stars].filter((a) => TOKEN.test(a)).slice(0, 200));

/** Rows with the starred ones first, each part keeping its order. */
export function starredFirst(rows, stars) {
  return [...rows.filter((r) => stars.has(r.token)), ...rows.filter((r) => !stars.has(r.token))];
}
