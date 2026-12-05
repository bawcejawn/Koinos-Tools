// Constant-product (x * y = k) pool math, in whole raw units (BigInt), exactly as the contracts do it.
// Written for this repo from the public constant-product formula; checked against KoinDX's own
// on-chain get_amount_out and get_amount_in (test/fixtures/mainnet-2026-12-05.json) and, end to
// end, against a real pool contract on the local test chain (e2e/swap-quote.e2e.js).
//
// Two fee models are in use on Koinos:
//  - 'uniswap-v2' (KoinDX, 25 bps): out = floor(in * (10000 - fee) * rOut / (rIn * 10000 + in * (10000 - fee)))
//  - 'fee-first'  (A Few Pools' pool contract): fee = ceil(in * fee / 10000), x = in - fee,
//                 out = floor(x * rOut / (rIn + x)); part of the fee (ownerShareBps) leaves the pool.
//
// Every function refuses (throws AmmError) where the contract would refuse, instead of
// returning a number the chain would not pay.

export const BPS = 10000n;
export const U64_MAX = 2n ** 64n - 1n;
export const U128_MAX = 2n ** 128n - 1n;
export const MODELS = Object.freeze(['uniswap-v2', 'fee-first']);

export class AmmError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'AmmError';
    this.code = code;
  }
}

const u64 = (value, name) => {
  if (typeof value !== 'bigint') throw new TypeError(`${name} must be a BigInt`);
  if (value < 0n || value > U64_MAX) throw new AmmError('range', `${name} is not a 64-bit amount`);
  return value;
};
const fits128 = (value) => {
  if (value > U128_MAX) throw new AmmError('overflow', 'the amount is too large for the pool contract');
  return value;
};

function checkFee(feeBps) {
  if (!(Number.isInteger(feeBps) || typeof feeBps === 'bigint')) throw new AmmError('fee', 'the fee must be a whole number of basis points');
  const fee = BigInt(feeBps);
  if (fee < 0n || fee >= BPS) throw new AmmError('fee', 'the fee must be between 0 and 9999 basis points');
  return fee;
}

// Amount out for an exact amount in. Returns 0n when the pool would pay nothing.
export function amountOut(model, amountIn, reserveIn, reserveOut, feeBps) {
  u64(amountIn, 'amountIn');
  u64(reserveIn, 'reserveIn');
  u64(reserveOut, 'reserveOut');
  const fee = checkFee(feeBps);
  if (amountIn === 0n) throw new AmmError('zero', 'the amount must be more than 0');
  if (reserveIn === 0n || reserveOut === 0n) throw new AmmError('empty', 'the pool has no liquidity');
  if (model === 'uniswap-v2') {
    const inWithFee = fits128(amountIn * (BPS - fee));
    const numerator = fits128(inWithFee * reserveOut);
    const denominator = fits128(reserveIn * BPS + inWithFee);
    return numerator / denominator;
  }
  if (model === 'fee-first') {
    const feeTaken = feeFirstFee(amountIn, fee);
    const x = amountIn - feeTaken;
    if (x === 0n) return 0n;
    if (reserveIn + x > U64_MAX) throw new AmmError('overflow', 'the amount is too large for the pool contract');
    return (x * reserveOut) / (reserveIn + x);
  }
  throw new AmmError('model', `unknown pool model: ${String(model).slice(0, 40)}`);
}

function feeFirstFee(amountIn, fee) {
  return (amountIn * fee + BPS - 1n) / BPS;
}

// The least amount in that gets at least `wanted` out.
// 'uniswap-v2' uses KoinDX's own formula (floor(...) + 1), so it matches get_amount_in exactly;
// other models search for the smallest amount whose amountOut covers it.
export function amountIn(model, wanted, reserveIn, reserveOut, feeBps) {
  u64(wanted, 'amountOut');
  u64(reserveIn, 'reserveIn');
  u64(reserveOut, 'reserveOut');
  const fee = checkFee(feeBps);
  if (wanted === 0n) throw new AmmError('zero', 'the amount must be more than 0');
  if (reserveIn === 0n || reserveOut === 0n) throw new AmmError('empty', 'the pool has no liquidity');
  if (wanted >= reserveOut) throw new AmmError('liquidity', 'the pool does not hold that much');
  if (model === 'uniswap-v2') {
    const numerator = fits128(fits128(reserveIn * wanted) * BPS);
    const denominator = fits128((reserveOut - wanted) * (BPS - fee));
    const result = numerator / denominator + 1n;
    if (result > U64_MAX) throw new AmmError('liquidity', 'the pool does not hold that much');
    return result;
  }
  if (!MODELS.includes(model)) throw new AmmError('model', `unknown pool model: ${String(model).slice(0, 40)}`);
  const pays = (x) => {
    try {
      return amountOut(model, x, reserveIn, reserveOut, fee) >= wanted;
    } catch (e) {
      if (e instanceof AmmError && e.code === 'overflow') return false;
      throw e;
    }
  };
  let lo = 1n;
  let hi = U64_MAX;
  if (!pays(hi)) throw new AmmError('liquidity', 'the pool does not hold that much');
  while (lo < hi) {
    const mid = (lo + hi) / 2n;
    if (pays(mid)) hi = mid;
    else lo = mid + 1n;
  }
  return lo;
}

// ---- pool snapshots ----
// { kind: 'cpmm', venue, model, feeBps, ownerShareBps?, address, tokenA, tokenB, reserveA, reserveB }

export function sides(pool, tokenIn) {
  if (tokenIn === pool.tokenA) return { tokenOut: pool.tokenB, reserveIn: pool.reserveA, reserveOut: pool.reserveB };
  if (tokenIn === pool.tokenB) return { tokenOut: pool.tokenA, reserveIn: pool.reserveB, reserveOut: pool.reserveA };
  throw new AmmError('token', 'this pool does not trade that token');
}

// What a swap in this pool pays, refusing what the contract would refuse:
// nothing out, or all of the pool's tokens out.
export function cpmmQuote(pool, tokenIn, amount) {
  const { tokenOut, reserveIn, reserveOut } = sides(pool, tokenIn);
  const out = amountOut(pool.model, amount, reserveIn, reserveOut, pool.feeBps);
  if (out === 0n) throw new AmmError('small', 'the amount is too small to get anything back');
  if (out >= reserveOut) throw new AmmError('liquidity', 'the pool does not hold that much');
  return { tokenOut, amountOut: out };
}

// The pool after that swap (a new object; the input is not changed). Used to price later
// swaps through the same pool in one quote.
export function cpmmAfter(pool, tokenIn, amount, out) {
  let kept = amount;
  if (pool.model === 'fee-first' && pool.ownerShareBps) {
    const fee = feeFirstFee(amount, BigInt(pool.feeBps));
    kept = amount - (fee * BigInt(pool.ownerShareBps)) / BPS;
  }
  if (tokenIn === pool.tokenA) return { ...pool, reserveA: pool.reserveA + kept, reserveB: pool.reserveB - out };
  return { ...pool, reserveB: pool.reserveB + kept, reserveA: pool.reserveA - out };
}

// Mid price as a fraction: how many raw units of tokenOut one raw unit of tokenIn is worth now,
// before fees and before the trade moves the price.
export function cpmmMid(pool, tokenIn) {
  const { reserveIn, reserveOut } = sides(pool, tokenIn);
  return { num: reserveOut, den: reserveIn };
}
