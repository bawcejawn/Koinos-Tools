// A pretend pool for the demo page and the tests: constant-product reserves, a trading fee, a clock, and the
// standard's accumulator. Nothing here touches a chain. All amounts are BigInt base units.
import { accumulate, normalize, spotQ64, twapQ64, MAX_U64 } from './twap.js';

const BPS = 10000n;

// Output of a constant-product swap with the fee taken from the input (KoinDX style), rounded down.
export function amountOut(amountIn, reserveIn, reserveOut, feeBps = 30n) {
  const fee = BigInt(feeBps);
  if (amountIn <= 0n || reserveIn <= 0n || reserveOut <= 0n) return 0n;
  const inWithFee = amountIn * (BPS - fee);
  return (inWithFee * reserveOut) / (reserveIn * BPS + inWithFee);
}

// Small seeded random numbers, so a demo run (and a test) is the same every time.
export function seededRandom(seed = 1) {
  let s = (Number(seed) >>> 0) || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

export class SimPool {
  // reserveA / reserveB in base units; startS: clock start (seconds).
  constructor({ reserveA, reserveB, feeBps = 30n, startS = 1_700_000_000, tokenA = 'A', tokenB = 'B' }) {
    this.feeBps = BigInt(feeBps);
    this.nowS = BigInt(startS);
    this.obs = {
      price_a_hi: '0', price_a_lo: '0', price_b_hi: '0', price_b_lo: '0', time_s: '0',
      token_a: tokenA, token_b: tokenB, reserve_a: BigInt(reserveA).toString(), reserve_b: BigInt(reserveB).toString(),
    };
    this.obs = accumulate(this.obs, this.nowS); // starts the clock
    this.history = [this.obs]; // every stored state, oldest first
  }

  get reserveA() { return BigInt(this.obs.reserve_a); }
  get reserveB() { return BigInt(this.obs.reserve_b); }

  // Spot price of A in B, Q64.64.
  spot() { return spotQ64(this.reserveA, this.reserveB); }

  // What get_price_observation would return right now.
  observe() { return accumulate(this.obs, this.nowS); }

  wait(seconds) {
    if (!(Number.isInteger(seconds) && seconds >= 0)) throw new Error('seconds must be a whole number >= 0');
    this.nowS += BigInt(seconds);
  }

  // Swap amountIn of A (sellA = true) or of B. Updates the totals first, with the old reserves (rule F1).
  swap(sellA, amountIn) {
    const amount = BigInt(amountIn);
    const [rin, rout] = sellA ? [this.reserveA, this.reserveB] : [this.reserveB, this.reserveA];
    const out = amountOut(amount, rin, rout, this.feeBps);
    if (out <= 0n || out >= rout) throw new Error('trade too small or too big for this pool');
    if (rin + amount > MAX_U64) throw new Error('reserve would pass 2^64 - 1');
    const next = accumulate(this.obs, this.nowS);
    next.reserve_a = (sellA ? rin + amount : rout - out).toString();
    next.reserve_b = (sellA ? rout - out : rin + amount).toString();
    this.obs = next;
    this.history.push(next);
    return out;
  }

  // The totals as they were at time t (seconds), from the stored history. t must be within the history.
  observationAt(t) {
    const at = BigInt(t);
    let base = null;
    for (const h of this.history) if (BigInt(h.time_s) <= at) base = h;
    if (!base || at > this.nowS) throw new Error('time outside the pool history');
    return accumulate(base, at);
  }

  // Time-weighted average of A in B over the last windowS seconds (or since the start, if shorter). Q64.64.
  twap(windowS) {
    const startS = BigInt(this.history[0].time_s);
    const from = this.nowS - BigInt(windowS) < startS ? startS : this.nowS - BigInt(windowS);
    if (from >= this.nowS) return this.spot();
    return twapQ64(this.observationAt(from), this.observe(), { minWindowS: 1 }).a;
  }
}

// A canned story for the demo: calm trading, then someone dumps a lot of token A to push the price down for a
// short time, then buys it back. Returns points { t, spot, twap } (Q64.64 BigInts) every stepS seconds.
// attack.size is a share of reserve A (0.5 = half of it); attack.holdS: how long the push is held.
export function attackStory({
  reserveA = 1_000_000n * 10n ** 8n, reserveB = 100_000n * 10n ** 8n, feeBps = 30n,
  calmS = 1800, stepS = 60, windowS = 1800, attack = { size: 0.5, holdS: 12 }, afterS = 1800, seed = 7,
} = {}) {
  const pool = new SimPool({ reserveA, reserveB, feeBps });
  const rnd = seededRandom(seed);
  const points = [];
  const mark = () => points.push({ t: Number(pool.nowS - BigInt(pool.history[0].time_s)), spot: pool.spot(), twap: pool.twap(windowS) });
  const calm = (seconds) => {
    for (let s = 0; s < seconds; s += stepS) {
      const sellA = rnd() < 0.5;
      const reserve = sellA ? pool.reserveA : pool.reserveB;
      pool.swap(sellA, (reserve * BigInt(1 + Math.floor(rnd() * 20))) / 10000n); // 0.01% to 0.2% of the pool
      pool.wait(stepS);
      mark();
    }
  };
  mark();
  calm(calmS);
  const before = { spot: pool.spot(), twap: pool.twap(windowS) };
  const size = BigInt(Math.round(attack.size * 1000));
  const got = pool.swap(true, (pool.reserveA * size) / 1000n);
  const during = { spot: pool.spot() };
  pool.wait(attack.holdS);
  during.twap = pool.twap(windowS);
  mark();
  pool.swap(false, got); // buys back with what it got (pays the fee twice)
  calm(afterS);
  return { points, before, during, pool };
}
