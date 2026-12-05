// The shared quote format (standards/swap-quote/README.md, version 1): build one from a router
// result, and check one received from anyone else before showing or using it.
//
// Every amount is a whole number of raw token units (amount x 10^decimals) written as a decimal
// string, so no precision is lost in JSON.

import { isAddress } from './proto.js';

export const STANDARD = 'koinos-swap-quote';
export const VERSION = 1;
export const MAX_SLIPPAGE_BPS = 5000;
export const MAX_TTL_SECONDS = 600;
const CLOCK_SKEW_MS = 60_000;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|[+-]\d{2}:\d{2})$/;
const time = (v) => (typeof v === 'string' && ISO_TIME.test(v) ? Date.parse(v) : NaN);
const U64_MAX = 2n ** 64n - 1n;
const DIGITS = /^(0|[1-9][0-9]{0,19})$/;
const VENUE_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const KINDS = ['cpmm', 'orderbook'];
const MODELS = ['uniswap-v2', 'fee-first'];

// Least amount the person accepts: amountOut less slippageBps, rounded down.
export function minimumOut(amountOut, slippageBps) {
  if (!Number.isInteger(slippageBps) || slippageBps < 0 || slippageBps > MAX_SLIPPAGE_BPS) throw new RangeError(`slippage must be 0 to ${MAX_SLIPPAGE_BPS} basis points`);
  return (amountOut * BigInt(10000 - slippageBps)) / 10000n;
}

// result: from bestRoute(). tokenIn / tokenOut: { address, symbol, decimals }.
export function buildQuote(result, { tokenIn, tokenOut, network, slippageBps = 50, blockHeight = null, readAt = new Date(), ttlSeconds = 30 }) {
  if (!result) throw new TypeError('no route');
  if (!Number.isInteger(ttlSeconds) || ttlSeconds < 1 || ttlSeconds > MAX_TTL_SECONDS) throw new RangeError(`ttlSeconds must be 1 to ${MAX_TTL_SECONDS}`);
  const routes = result.routes.map((r) => {
    const min = minimumOut(r.amountOut, slippageBps);
    return {
      amountIn: String(r.amountIn),
      amountOut: String(r.amountOut),
      minAmountOut: String(min),
      legs: r.legs.map((l) => {
        const leg = {
          venue: l.venue.venue,
          kind: l.venue.kind,
          contract: l.venue.address,
          tokenIn: l.tokenIn,
          tokenOut: l.tokenOut,
          amountIn: String(l.amountIn),
          amountOut: String(l.amountOut),
          exact: l.exact,
        };
        if (l.venue.kind === 'cpmm') {
          leg.model = l.venue.model;
          leg.feeBps = Number(l.venue.feeBps);
        } else {
          leg.market = String(l.venue.marketId);
        }
        return leg;
      }),
    };
  });
  const at = readAt instanceof Date ? readAt : new Date(readAt);
  return {
    standard: STANDARD,
    version: VERSION,
    network,
    tokenIn: token(tokenIn),
    tokenOut: token(tokenOut),
    amountIn: String(result.amountIn),
    amountOut: String(result.amountOut),
    minAmountOut: String(routes.reduce((s, r) => s + BigInt(r.minAmountOut), 0n)),
    slippageBps,
    priceImpactBps: result.priceImpactBps,
    exact: result.exact,
    routes,
    basis: { blockHeight: blockHeight === null ? null : String(blockHeight), readAt: at.toISOString() },
    expiresAt: new Date(at.getTime() + ttlSeconds * 1000).toISOString(),
  };
}

function token(t) {
  const out = { address: t.address, decimals: t.decimals };
  if (t.symbol !== undefined) out.symbol = t.symbol;
  return out;
}

// Checks a quote against the standard. Returns a list of problems (empty = valid).
// Pass { now } to also check that it has not expired.
export function validateQuote(q, { now } = {}) {
  const p = [];
  const amount = (v, where) => {
    if (typeof v !== 'string' || !DIGITS.test(v) || BigInt(v) > U64_MAX) {
      p.push(`${where} must be a whole number of raw units, as a string`);
      return null;
    }
    return BigInt(v);
  };
  const addr = (v, where) => {
    if (!isAddress(v)) p.push(`${where} must be a Koinos address`);
  };
  if (!q || typeof q !== 'object' || Array.isArray(q)) return ['a quote must be an object'];
  if (q.standard !== STANDARD) p.push(`standard must be "${STANDARD}"`);
  if (q.version !== VERSION) p.push(`version must be ${VERSION}`);
  if (typeof q.network !== 'string' || !/^[A-Za-z0-9_=\-]{1,64}$/.test(q.network)) p.push('network must be "mainnet", "harbinger", "local" or a chain id');
  for (const side of ['tokenIn', 'tokenOut']) {
    const t = q[side];
    if (!t || typeof t !== 'object') {
      p.push(`${side} is missing`);
      continue;
    }
    addr(t.address, `${side}.address`);
    if (!Number.isInteger(t.decimals) || t.decimals < 0 || t.decimals > 18) p.push(`${side}.decimals must be 0 to 18`);
    if (t.symbol !== undefined && (typeof t.symbol !== 'string' || t.symbol.length > 16)) p.push(`${side}.symbol must be short text`);
  }
  if (q.tokenIn?.address && q.tokenIn.address === q.tokenOut?.address) p.push('tokenIn and tokenOut must differ');
  const amountIn = amount(q.amountIn, 'amountIn');
  const amountOut = amount(q.amountOut, 'amountOut');
  const minOut = amount(q.minAmountOut, 'minAmountOut');
  if (amountIn === 0n) p.push('amountIn must be more than 0');
  if (!Number.isInteger(q.slippageBps) || q.slippageBps < 0 || q.slippageBps > MAX_SLIPPAGE_BPS) p.push(`slippageBps must be 0 to ${MAX_SLIPPAGE_BPS}`);
  if (q.priceImpactBps !== null && (!Number.isInteger(q.priceImpactBps) || q.priceImpactBps < 0 || q.priceImpactBps > 10000)) p.push('priceImpactBps must be 0 to 10000, or null');
  if (typeof q.exact !== 'boolean') p.push('exact must be true or false');
  if (!Array.isArray(q.routes) || q.routes.length === 0 || q.routes.length > 8) {
    p.push('routes must list 1 to 8 routes');
    return p;
  }
  let sumIn = 0n;
  let sumOut = 0n;
  let sumMin = 0n;
  let allExact = true;
  q.routes.forEach((r, i) => {
    const w = `routes[${i}]`;
    if (!r || typeof r !== 'object') {
      p.push(`${w} must be an object`);
      return;
    }
    const rin = amount(r.amountIn, `${w}.amountIn`);
    const rout = amount(r.amountOut, `${w}.amountOut`);
    const rmin = amount(r.minAmountOut, `${w}.minAmountOut`);
    if (rin === 0n) p.push(`${w}.amountIn must be more than 0`);
    if (rin !== null) sumIn += rin;
    if (rout !== null) sumOut += rout;
    if (rmin !== null) sumMin += rmin;
    if (rout !== null && rmin !== null && Number.isInteger(q.slippageBps) && q.slippageBps >= 0 && q.slippageBps <= MAX_SLIPPAGE_BPS && rmin !== minimumOut(rout, q.slippageBps)) {
      p.push(`${w}.minAmountOut must be amountOut less slippageBps, rounded down`);
    }
    if (!Array.isArray(r.legs) || r.legs.length === 0 || r.legs.length > 4) {
      p.push(`${w}.legs must list 1 to 4 legs`);
      return;
    }
    let token = q.tokenIn?.address;
    let carried = rin;
    const seen = new Set();
    r.legs.forEach((l, j) => {
      const lw = `${w}.legs[${j}]`;
      if (!l || typeof l !== 'object') {
        p.push(`${lw} must be an object`);
        return;
      }
      if (typeof l.venue !== 'string' || !VENUE_ID.test(l.venue)) p.push(`${lw}.venue must be a short lowercase name`);
      if (!KINDS.includes(l.kind)) p.push(`${lw}.kind must be ${KINDS.join(' or ')}`);
      addr(l.contract, `${lw}.contract`);
      addr(l.tokenIn, `${lw}.tokenIn`);
      addr(l.tokenOut, `${lw}.tokenOut`);
      if (l.tokenIn !== token) p.push(`${lw}.tokenIn must be the token the route holds at that point`);
      if (l.tokenIn === l.tokenOut) p.push(`${lw} must swap two different tokens`);
      if (seen.has(l.tokenOut) || l.tokenOut === q.tokenIn?.address) p.push(`${lw} goes back to a token the route already held`);
      seen.add(l.tokenOut);
      const lin = amount(l.amountIn, `${lw}.amountIn`);
      const lout = amount(l.amountOut, `${lw}.amountOut`);
      if (lin !== null && carried !== null && lin !== carried) p.push(`${lw}.amountIn must equal what the route holds at that point`);
      if (lin === 0n) p.push(`${lw}.amountIn must be more than 0`);
      if (lout === 0n) p.push(`${lw}.amountOut must be more than 0`);
      if (typeof l.exact !== 'boolean') p.push(`${lw}.exact must be true or false`);
      if (l.exact === false) allExact = false;
      if (l.kind === 'cpmm') {
        if (!MODELS.includes(l.model)) p.push(`${lw}.model must be ${MODELS.join(' or ')}`);
        if (!Number.isInteger(l.feeBps) || l.feeBps < 0 || l.feeBps >= 10000) p.push(`${lw}.feeBps must be 0 to 9999`);
      }
      if (l.kind === 'orderbook') {
        if (typeof l.market !== 'string' || !DIGITS.test(l.market)) p.push(`${lw}.market must be the market number, as a string`);
        if (l.exact !== false) p.push(`${lw}.exact must be false: order book quotes are estimates`);
      }
      token = l.tokenOut;
      carried = lout;
    });
    if (token !== q.tokenOut?.address) p.push(`${w} must end in tokenOut`);
    if (carried !== null && rout !== null && carried !== rout) p.push(`${w}.amountOut must equal its last leg's amountOut`);
  });
  if (amountIn !== null && sumIn !== amountIn) p.push('the routes\' amountIn must add up to amountIn');
  if (amountOut !== null && sumOut !== amountOut) p.push('the routes\' amountOut must add up to amountOut');
  if (minOut !== null && sumMin !== minOut) p.push('the routes\' minAmountOut must add up to minAmountOut');
  if (q.exact === true && !allExact) p.push('exact must be false when any leg is an estimate');
  const read = time(q.basis?.readAt);
  const expires = time(q.expiresAt);
  if (!q.basis || typeof q.basis !== 'object' || Number.isNaN(read)) p.push('basis.readAt must be a date and time');
  if (q.basis && q.basis.blockHeight !== null && (typeof q.basis.blockHeight !== 'string' || !DIGITS.test(q.basis.blockHeight))) p.push('basis.blockHeight must be a number as a string, or null');
  if (Number.isNaN(expires)) p.push('expiresAt must be a date and time');
  else if (!Number.isNaN(read) && (expires <= read || expires - read > 10 * 60 * 1000)) p.push('expiresAt must be after basis.readAt, by at most 10 minutes');
  if (now !== undefined) {
    const t = new Date(now).getTime();
    if (!Number.isNaN(expires) && t > expires) p.push('the quote has expired: get a new one');
    if (!Number.isNaN(read) && read > t + CLOCK_SKEW_MS) p.push('basis.readAt is in the future');
  }
  return p;
}
