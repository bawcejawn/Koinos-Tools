// Finds the best way to swap one token for another across many pools and order books:
// one route of up to `maxHops` swaps, or the same amount split across up to `maxSplits` routes.
// Pure and synchronous: give it snapshots of the venues (read with chain.js, or demo data).
//
// Routes are priced the way they would run on chain: one after another, each leg on the pool
// as the earlier legs left it. So two routes through the same pool are priced honestly.

import { AmmError, cpmmAfter, cpmmMid, cpmmQuote } from './amm.js';
import { bookAfter, bookMid, bookQuote } from './orderbook.js';

export const DEFAULTS = Object.freeze({ maxHops: 3, maxSplits: 3, slices: 20, candidates: 8 });
// The quote format allows at most 4 legs per route and 8 routes.
export const LIMITS = Object.freeze({ maxHops: 4, maxSplits: 8 });

const tokensOf = (v) => (v.kind === 'orderbook' ? [v.base, v.quote] : [v.tokenA, v.tokenB]);

// One leg on one venue. Returns { tokenOut, amountOut, next, exact } or throws AmmError.
export function legQuote(venue, tokenIn, amount) {
  if (venue.kind === 'cpmm') {
    const q = cpmmQuote(venue, tokenIn, amount);
    return { tokenOut: q.tokenOut, amountOut: q.amountOut, next: cpmmAfter(venue, tokenIn, amount, q.amountOut), exact: venue.exact !== false };
  }
  if (venue.kind === 'orderbook') {
    const q = bookQuote(venue, tokenIn, amount);
    return { tokenOut: q.tokenOut, amountOut: q.amountOut, next: bookAfter(venue, q.fills), exact: false };
  }
  throw new AmmError('kind', 'unknown venue kind');
}

function legMid(venue, tokenIn) {
  return venue.kind === 'orderbook' ? bookMid(venue, tokenIn) : cpmmMid(venue, tokenIn);
}

// Every path from tokenIn to tokenOut that uses each venue and each token at most once.
// A path is a list of { venue id, tokenIn, tokenOut }.
export function findPaths(venues, tokenIn, tokenOut, maxHops = DEFAULTS.maxHops) {
  const byToken = new Map();
  for (const v of venues) {
    for (const t of tokensOf(v)) {
      if (!byToken.has(t)) byToken.set(t, []);
      byToken.get(t).push(v);
    }
  }
  const paths = [];
  const walk = (token, path, seenTokens, seenVenues) => {
    if (path.length >= maxHops) return;
    for (const v of byToken.get(token) || []) {
      if (seenVenues.has(v.id)) continue;
      const [a, b] = tokensOf(v);
      const next = token === a ? b : a;
      if (seenTokens.has(next)) continue;
      const step = [...path, { id: v.id, tokenIn: token, tokenOut: next }];
      if (next === tokenOut) {
        paths.push(step);
        continue;
      }
      seenTokens.add(next);
      seenVenues.add(v.id);
      walk(next, step, seenTokens, seenVenues);
      seenTokens.delete(next);
      seenVenues.delete(v.id);
    }
  };
  if (tokenIn !== tokenOut) walk(tokenIn, [], new Set([tokenIn]), new Set());
  return paths;
}

// Runs one path on the given venue state (Map id -> snapshot). Returns legs and the new state,
// or null if any leg would be refused.
function runPath(path, amount, state) {
  const legs = [];
  const next = new Map(state);
  let x = amount;
  for (const step of path) {
    const venue = next.get(step.id);
    let q;
    try {
      q = legQuote(venue, step.tokenIn, x);
    } catch (e) {
      if (e instanceof AmmError) return null;
      throw e;
    }
    legs.push({ venue, tokenIn: step.tokenIn, tokenOut: step.tokenOut, amountIn: x, amountOut: q.amountOut, exact: q.exact });
    next.set(step.id, q.next);
    x = q.amountOut;
  }
  return { legs, amountOut: x, state: next };
}

// Runs routes [{ path, amountIn }] one after another on fresh state.
function runRoutes(routes, state) {
  let s = state;
  const out = [];
  for (const r of routes) {
    const run = runPath(r.path, r.amountIn, s);
    if (!run) return null;
    s = run.state;
    out.push({ path: r.path, amountIn: r.amountIn, amountOut: run.amountOut, legs: run.legs });
  }
  return out;
}

// Mid-price value of amountIn along a path, before fees and price moves (a fraction).
function pathMid(path, state) {
  let num = 1n;
  let den = 1n;
  for (const step of path) {
    const m = legMid(state.get(step.id), step.tokenIn);
    if (!m || m.num === 0n || m.den === 0n) return null;
    num *= m.num;
    den *= m.den;
  }
  return { num, den };
}

// The best quote. venues: snapshots, each with a unique `id`. Returns null when nothing can fill it.
// Options: maxHops, maxSplits, slices, includeEstimates (order books and other inexact venues).
export function bestRoute(venues, tokenIn, tokenOut, amountIn, options = {}) {
  const o = { ...DEFAULTS, ...options };
  for (const k of ['maxHops', 'maxSplits']) {
    if (!Number.isInteger(o[k]) || o[k] < 1 || o[k] > LIMITS[k]) throw new RangeError(`${k} must be 1 to ${LIMITS[k]}`);
  }
  if (typeof amountIn !== 'bigint' || amountIn <= 0n) throw new TypeError('amountIn must be a BigInt above 0');
  const ids = new Set();
  for (const v of venues) {
    if (ids.has(v.id)) throw new TypeError(`venue id used twice: ${String(v.id).slice(0, 60)}`);
    ids.add(v.id);
  }
  const usable = venues.filter((v) => o.includeEstimates || (v.kind !== 'orderbook' && v.exact !== false));
  const state = new Map(usable.map((v) => [v.id, v]));
  const paths = findPaths(usable, tokenIn, tokenOut, o.maxHops);

  const ranked = paths
    .map((path) => ({ path, run: runPath(path, amountIn, state) }))
    .filter((p) => p.run)
    .sort((a, b) => (a.run.amountOut > b.run.amountOut ? -1 : a.run.amountOut < b.run.amountOut ? 1 : a.path.length - b.path.length))
    .slice(0, o.candidates);

  let best = null;
  // The split tries the best-ranked paths first, then paths that could not fill the whole amount
  // (they may still take a slice), up to 64 in all.
  const rankedSet = new Set(ranked.map((r) => r.path));
  const splitPool = [...ranked.map((r) => r.path), ...paths.filter((p) => !rankedSet.has(p))].slice(0, 64);
  if (ranked.length) best = runRoutes([{ path: ranked[0].path, amountIn }], state);

  if (o.maxSplits > 1 && splitPool.length > 1) {
    const split = splitGreedy(splitPool, amountIn, state, o);
    if (split && (!best || total(split) > total(best))) best = split;
  }
  if (!best) return null;

  // Price impact: how much less than the current mid price this gets, fees included.
  let midOut = 0n;
  let midOk = true;
  for (const r of best) {
    const m = pathMid(r.path, state);
    if (!m) {
      midOk = false;
      break;
    }
    midOut += (r.amountIn * m.num) / m.den;
  }
  const amountOut = total(best);
  const priceImpactBps = midOk && midOut > 0n ? (midOut > amountOut ? Number(((midOut - amountOut) * 10000n + midOut - 1n) / midOut) : 0) : null;
  return {
    tokenIn,
    tokenOut,
    amountIn,
    amountOut,
    priceImpactBps,
    exact: best.every((r) => r.legs.every((l) => l.exact)),
    routes: best.map((r) => ({ amountIn: r.amountIn, amountOut: r.amountOut, legs: r.legs })),
  };
}

const total = (routes) => routes.reduce((sum, r) => sum + r.amountOut, 0n);

// Splits amountIn into `slices` parts and gives each part to the route that pays most for it,
// given what the earlier parts did to the pools. At most maxSplits routes are used.
function splitGreedy(paths, amountIn, state, o) {
  const slices = BigInt(Math.max(1, Math.min(o.slices, 1000)));
  const step = amountIn / slices;
  if (step === 0n) return null;
  let s = state;
  const alloc = new Map();
  let given = 0n;
  for (let i = 0n; i < slices; i++) {
    const part = i === slices - 1n ? amountIn - given : step;
    let pick = null;
    for (let p = 0; p < paths.length; p++) {
      if (!alloc.has(p) && alloc.size >= o.maxSplits) continue;
      const run = runPath(paths[p], part, s);
      if (run && (!pick || run.amountOut > pick.run.amountOut)) pick = { p, run };
    }
    if (!pick) return null;
    alloc.set(pick.p, (alloc.get(pick.p) || 0n) + part);
    s = pick.run.state;
    given += part;
  }
  const routes = [...alloc.entries()].map(([p, amount]) => ({ path: paths[p], amountIn: amount }));
  return runRoutes(routes, state);
}
