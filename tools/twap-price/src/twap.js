// Open Price Feed math (standards/twap-price/README.md). Pure functions, exact integer math with BigInt.
// Works the same in Node.js and in the browser. No network, no keys.
//
// An observation is what a feed's get_price_observation returns:
//   { price_a_hi, price_a_lo, price_b_hi, price_b_lo, time_s, token_a, token_b, reserve_a, reserve_b }
// Numbers may be strings, numbers or BigInts (koilib returns 64-bit numbers as strings, and leaves out zeros).

export const Q64 = 1n << 64n;
export const MOD128 = 1n << 128n;
export const MAX_U64 = Q64 - 1n;

// Smallest window this library accepts unless told otherwise. The standard says to use far longer
// windows (30 minutes or more) before acting on a price.
export const MIN_WINDOW_S = 60;

export class PriceFeedError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'PriceFeedError';
    this.code = code;
  }
}

// A whole number between 0 and 2^64 - 1, from a string, number or BigInt. Missing means 0 (protobuf leaves
// zeros out).
export function u64(value, name = 'value') {
  if (value === undefined || value === null || value === '') return 0n;
  let n;
  if (typeof value === 'bigint') n = value;
  else if (typeof value === 'number' && Number.isSafeInteger(value)) n = BigInt(value);
  else if (typeof value === 'string' && /^\d{1,20}$/.test(value)) n = BigInt(value);
  else throw new PriceFeedError('bad-number', `${name} is not a whole number`);
  if (n < 0n || n > MAX_U64) throw new PriceFeedError('bad-number', `${name} is out of range`);
  return n;
}

export const join128 = (hi, lo) => (u64(hi, 'hi') << 64n) | u64(lo, 'lo');
export const split128 = (value) => {
  const v = ((value % MOD128) + MOD128) % MOD128;
  return { hi: v >> 64n, lo: v & MAX_U64 };
};

// Price of token_a in token_b (base units), as a Q64.64 number: floor(reserveB * 2^64 / reserveA). 0 = no price.
export function spotQ64(reserveA, reserveB) {
  const a = u64(reserveA, 'reserve_a'), b = u64(reserveB, 'reserve_b');
  if (a === 0n || b === 0n) return 0n;
  return (b << 64n) / a;
}

// Reads an observation into BigInts. Token fields stay as they are (address text or bytes).
export function normalize(o) {
  if (!o || typeof o !== 'object') throw new PriceFeedError('bad-observation', 'observation missing');
  return {
    priceA: join128(o.price_a_hi, o.price_a_lo),
    priceB: join128(o.price_b_hi, o.price_b_lo),
    timeS: u64(o.time_s, 'time_s'),
    tokenA: o.token_a ?? '',
    tokenB: o.token_b ?? '',
    reserveA: u64(o.reserve_a, 'reserve_a'),
    reserveB: u64(o.reserve_b, 'reserve_b'),
  };
}

// Back to the wire shape, with 64-bit numbers as strings (what koilib expects).
export function toObservation(n) {
  const a = split128(n.priceA), b = split128(n.priceB);
  return {
    price_a_hi: a.hi.toString(), price_a_lo: a.lo.toString(),
    price_b_hi: b.hi.toString(), price_b_lo: b.lo.toString(),
    time_s: n.timeS.toString(),
    token_a: n.tokenA, token_b: n.tokenB,
    reserve_a: n.reserveA.toString(), reserve_b: n.reserveB.toString(),
  };
}

// One accumulator step, exactly as a feed must do it (see the standard, rules F1 to F5): carry the totals from
// o.time_s to nowS with the reserves in o. Returns a new observation (wire shape).
export function accumulate(observation, nowS) {
  const o = normalize(observation);
  const now = u64(nowS, 'now_s');
  if (o.timeS !== 0n && now <= o.timeS) return toObservation(o);
  const r = { ...o, timeS: now };
  if (o.timeS === 0n || o.reserveA === 0n || o.reserveB === 0n) return toObservation(r);
  const dt = now - o.timeS;
  r.priceA = (o.priceA + spotQ64(o.reserveA, o.reserveB) * dt) % MOD128;
  r.priceB = (o.priceB + spotQ64(o.reserveB, o.reserveA) * dt) % MOD128;
  return toObservation(r);
}

const sameToken = (x, y) => {
  if (typeof x === 'string' && typeof y === 'string') return x === y;
  if (x instanceof Uint8Array && y instanceof Uint8Array) return x.length === y.length && x.every((v, i) => v === y[i]);
  return false;
};

// Time-weighted average between two observations of the same feed, taken at different times.
// Returns { a, b, seconds } where a = average price of token_a in token_b and b = the other way round,
// both Q64.64 BigInts in base units. Throws a PriceFeedError (with a code) when the readings can't be used.
// options.minWindowS: shortest accepted window (default MIN_WINDOW_S; the standard says never below 60 s for real
// use, so only tests and test numbers should lower it). options.requireTokens: both readings must name their
// tokens (rule R1); set false only for feeds that leave fields 6 and 7 out, such as A Few Pools' get_oracle, after
// learning the token order from the pool itself.
export function twapQ64(start, end, { minWindowS = MIN_WINDOW_S, requireTokens = true } = {}) {
  const s = normalize(start), e = normalize(end);
  if (s.timeS === 0n || e.timeS === 0n) throw new PriceFeedError('not-started', 'the feed has not started yet (time_s is 0)');
  const named = Boolean(s.tokenA || s.tokenB || e.tokenA || e.tokenB);
  if (requireTokens && !named) throw new PriceFeedError('no-tokens', 'the readings do not say which tokens they are for');
  if (named && !(sameToken(s.tokenA, e.tokenA) && sameToken(s.tokenB, e.tokenB))) {
    throw new PriceFeedError('different-pair', 'the two readings are for a different pair or token order');
  }
  if (e.timeS <= s.timeS) throw new PriceFeedError('no-time', 'the second reading must be later than the first');
  const seconds = e.timeS - s.timeS;
  if (seconds < BigInt(minWindowS)) {
    throw new PriceFeedError('window-too-short', `the readings are ${seconds} s apart; at least ${minWindowS} s are needed`);
  }
  // Subtraction modulo 2^128: correct even when a total wrapped around between the readings.
  const a = ((e.priceA - s.priceA + MOD128) % MOD128) / seconds;
  const b = ((e.priceB - s.priceB + MOD128) % MOD128) / seconds;
  return { a, b, seconds: Number(seconds) };
}

// A Q64.64 price in base units -> decimal text in whole tokens, with `digits` digits after the point (rounded to the
// nearest; the Q64.64 form itself is already a hair below the exact ratio, so rounding down would show 0.2499 for 0.25).
// decimalsA / decimalsB: the tokens' decimals (KOIN has 8).
export function q64ToDecimal(q64, decimalsA = 8, decimalsB = 8, digits = 8) {
  if (typeof q64 !== 'bigint' || q64 < 0n) throw new PriceFeedError('bad-number', 'price must be a BigInt >= 0');
  for (const [name, v] of [['decimalsA', decimalsA], ['decimalsB', decimalsB], ['digits', digits]]) {
    if (!Number.isInteger(v) || v < 0 || v > 36) throw new PriceFeedError('bad-number', `${name} must be 0 to 36`);
  }
  // whole-token price = q64 / 2^64 * 10^(decimalsA - decimalsB)
  let num = q64 * 10n ** BigInt(digits), den = Q64;
  if (decimalsA >= decimalsB) num *= 10n ** BigInt(decimalsA - decimalsB);
  else den *= 10n ** BigInt(decimalsB - decimalsA);
  const scaled = (2n * num + den) / (2n * den);
  if (digits === 0) return scaled.toString();
  const text = scaled.toString().padStart(digits + 1, '0');
  return `${text.slice(0, -digits)}.${text.slice(-digits)}`;
}

// Same as q64ToDecimal, as a JavaScript number (for charts and display only; never for amounts).
export const q64ToNumber = (q64, decimalsA = 8, decimalsB = 8) => Number(q64ToDecimal(q64, decimalsA, decimalsB, 12));

// How far the current spot price is from the average, in basis points (1% = 100). Positive = spot is higher.
export function deviationBps(spot, average) {
  if (typeof spot !== 'bigint' || typeof average !== 'bigint' || average <= 0n) {
    throw new PriceFeedError('bad-number', 'spot and average must be BigInts and average > 0');
  }
  return Number(((spot - average) * 10000n) / average);
}

// A Q64.64 price as text with about `significant` meaningful digits, for showing small and large prices alike
// (0.0000312456 as well as 2650.12). Rounded to the nearest; never in scientific notation.
export function q64ToSignificant(q64, decimalsA = 8, decimalsB = 8, significant = 6) {
  if (!Number.isInteger(significant) || significant < 1 || significant > 18) throw new PriceFeedError('bad-number', 'significant must be 1 to 18');
  const full = q64ToDecimal(q64, decimalsA, decimalsB, 36);
  const [whole, frac] = full.split('.');
  if (whole !== '0') {
    const keep = Math.max(0, significant - whole.length);
    return keep === 0 ? q64ToDecimal(q64, decimalsA, decimalsB, 0) : q64ToDecimal(q64, decimalsA, decimalsB, keep);
  }
  const zeros = frac.match(/^0*/)[0].length;
  if (zeros === frac.length) return '0';
  return q64ToDecimal(q64, decimalsA, decimalsB, Math.min(36, zeros + significant));
}
