// Reads Open Price Feed observations from a Koinos node with koilib. Read only: nothing is signed or sent.
// Works in Node.js and in the browser (the page maps 'koilib' to the browser bundle).
import { Contract } from 'koilib';
import { PRICE_FEED_ABI } from './abi.js';
import { PriceFeedError, normalize, twapQ64, MIN_WINDOW_S } from './twap.js';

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Reads twice, windowS seconds apart (by block time), and returns the time-weighted average.
// onWait(secondsLeft) is called after each check while waiting. signal: an AbortSignal to stop early.
// Polls at most every maxPollMs (default 10 s), gives up after timeoutMs (default twice the window plus 2 minutes)
// so a stopped chain can't keep it waiting forever, and refuses a clock that goes back.
export async function measureTwap(provider, feedId, tokenA, tokenB, {
  windowS = MIN_WINDOW_S, onWait, signal, maxPollMs = 10_000, timeoutMs = (2 * windowS + 120) * 1000, now = Date.now,
} = {}) {
  const deadline = now() + timeoutMs;
  const first = await readObservation(provider, feedId, tokenA, tokenB);
  if (normalize(first).timeS === 0n) throw new PriceFeedError('not-started', 'the feed has not started yet (time_s is 0)');
  const startS = Number(first.time_s);
  for (;;) {
    if (signal?.aborted) throw new PriceFeedError('stopped', 'stopped');
    if (now() > deadline) throw new PriceFeedError('timeout', 'the chain did not reach the end of the window in time (is the node keeping up?)');
    const reading = await readObservation(provider, feedId, tokenA, tokenB);
    if (Number(reading.time_s) < startS) throw new PriceFeedError('clock-back', 'the feed\'s clock went back: the node may have switched or rolled back');
    const left = startS + windowS - Number(reading.time_s);
    if (left <= 0) return { start: first, end: reading, ...twapQ64(first, reading, { minWindowS: windowS }) };
    onWait?.(left);
    await sleep(Math.max(0, Math.min(left * 1000, maxPollMs)));
  }
}
