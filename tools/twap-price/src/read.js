// Reads Open Price Feed observations from a Koinos node with koilib. Read only: nothing is signed or sent.
// Works in Node.js and in the browser (the page maps 'koilib' to the browser bundle).
import { Contract } from 'koilib';
import { AFP_POOL_ABI, PRICE_FEED_ABI } from './abi.js';
import { PriceFeedError, normalize, spotQ64, twapQ64, MIN_WINDOW_S } from './twap.js';

const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{26,35}$/;

export function assertAddress(value, name = 'address') {
  const text = String(value ?? '').trim();
  if (!ADDRESS.test(text)) throw new PriceFeedError('bad-address', `${name} is not a Koinos address`);
  return text;
}

// One reading of get_price_observation. tokenA / tokenB in either order. Returns the observation with every
// field present (zeros filled in), 64-bit numbers as strings.
export async function readObservation(provider, feedId, tokenA, tokenB) {
  const id = assertAddress(feedId, 'price feed contract');
  const args = { token_a: assertAddress(tokenA, 'token A'), token_b: assertAddress(tokenB, 'token B') };
  if (args.token_a === args.token_b) throw new PriceFeedError('same-token', 'token A and token B must be different tokens');
  const contract = new Contract({ id, abi: PRICE_FEED_ABI, provider });
  const { result } = await contract.functions.get_price_observation(args);
  if (!result) throw new PriceFeedError('no-answer', 'the contract gave no price observation');
  const o = { price_a_hi: '0', price_a_lo: '0', price_b_hi: '0', price_b_lo: '0', time_s: '0', reserve_a: '0', reserve_b: '0', ...result };
  normalize(o); // throws on anything that is not a valid observation
  const tokens = [o.token_a, o.token_b];
  if (o.token_a === o.token_b || !tokens.includes(args.token_a) || !tokens.includes(args.token_b)) {
    throw new PriceFeedError('different-pair', 'the contract answered for a different pair');
  }
  return o;
}

// One reading of an A Few Pools pool (v2 or later), in the standard's shape: totals from get_oracle, the pool's
// token order and reserves from get_pool (read first). The two reads may land one block apart; only the totals are used for the
// average, the reserves only for display and liquidity checks.
export async function readAfpObservation(provider, poolContract, tokenA, tokenB) {
  const id = assertAddress(poolContract, 'pool contract');
  const args = { token_a: assertAddress(tokenA, 'token A'), token_b: assertAddress(tokenB, 'token B') };
  if (args.token_a === args.token_b) throw new PriceFeedError('same-token', 'token A and token B must be different tokens');
  const contract = new Contract({ id, abi: AFP_POOL_ABI, provider });
  // get_pool first: the pool's get_oracle fails with a raw error when the pair has no pool.
  const { result: pool } = await contract.functions.get_pool(args);
  if (!pool?.exists) throw new PriceFeedError('no-pool', 'there is no pool for this pair in that contract');
  if (pool.token_a === pool.token_b || ![pool.token_a, pool.token_b].includes(args.token_a) || ![pool.token_a, pool.token_b].includes(args.token_b)) {
    throw new PriceFeedError('different-pair', 'the contract answered for a different pair');
  }
  const { result: oracle } = await contract.functions.get_oracle(args);
  const o = {
    price_a_hi: '0', price_a_lo: '0', price_b_hi: '0', price_b_lo: '0', time_s: '0', ...(oracle ?? {}),
    token_a: pool.token_a, token_b: pool.token_b, reserve_a: pool.reserve_a ?? '0', reserve_b: pool.reserve_b ?? '0',
  };
  normalize(o);
  return o;
}

// The reader for a feed kind: 'standard' (get_price_observation) or 'a-few-pools' (get_oracle + get_pool).
export function readerFor(kind = 'standard') {
  if (kind === 'standard') return readObservation;
  if (kind === 'a-few-pools') return readAfpObservation;
  throw new PriceFeedError('bad-kind', 'unknown kind of price feed');
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Reads twice, windowS seconds apart (by block time), and returns the time-weighted average. kind: see readerFor.
// onWait(secondsLeft) is called after each check while waiting. signal: an AbortSignal to stop early.
// Polls at most every maxPollMs (default 10 s), gives up after timeoutMs (default twice the window plus 2 minutes)
// so a stopped chain can't keep it waiting forever, and refuses a clock that goes back.
export async function measureTwap(provider, feedId, tokenA, tokenB, {
  windowS = MIN_WINDOW_S, onWait, signal, maxPollMs = 10_000, timeoutMs = (2 * windowS + 120) * 1000, now = Date.now,
  kind = 'standard',
} = {}) {
  const read = readerFor(kind);
  const deadline = now() + timeoutMs;
  const first = await read(provider, feedId, tokenA, tokenB);
  if (normalize(first).timeS === 0n) throw new PriceFeedError('not-started', 'the feed has not started yet (time_s is 0)');
  const startS = Number(first.time_s);
  for (;;) {
    if (signal?.aborted) throw new PriceFeedError('stopped', 'stopped');
    if (now() > deadline) throw new PriceFeedError('timeout', 'the chain did not reach the end of the window in time (is the node keeping up?)');
    const reading = await read(provider, feedId, tokenA, tokenB);
    if (Number(reading.time_s) < startS) throw new PriceFeedError('clock-back', 'the feed\'s clock went back: the node may have switched or rolled back');
    const left = startS + windowS - Number(reading.time_s);
    if (left <= 0) return { start: first, end: reading, ...twapQ64(first, reading, { minWindowS: windowS }) };
    onWait?.(left);
    await sleep(Math.max(0, Math.min(left * 1000, maxPollMs)));
  }
}

// A measureTwap result turned the way a person asked: the price of `base` in the other token, whatever the feed's
// own order. Returns { average, spot, baseReserve, quoteReserve } (Q64.64 BigInts and base-unit reserves).
export function priceOf(result, base) {
  const { end } = result ?? {};
  if (!end) throw new PriceFeedError('bad-observation', 'no reading');
  if (base === end.token_a) {
    return { average: result.a, spot: spotQ64(end.reserve_a, end.reserve_b), baseReserve: BigInt(end.reserve_a), quoteReserve: BigInt(end.reserve_b) };
  }
  if (base === end.token_b) {
    return { average: result.b, spot: spotQ64(end.reserve_b, end.reserve_a), baseReserve: BigInt(end.reserve_b), quoteReserve: BigInt(end.reserve_a) };
  }
  throw new PriceFeedError('different-pair', 'that token is not in this pool');
}
