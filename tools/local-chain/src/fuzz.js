// Seeded random numbers for the stress tests ("fuzz" tests) that run on the local test chain.
// The same seed always gives the same sequence, so a failure can be replayed exactly:
//   STRESS_SEED=1234 npm run test:token-launch
// Each test prints the seed it used. Never used for keys (keys come from crypto.getRandomValues).

const U64_MAX = 2n ** 64n - 1n;

/** The seed to use: STRESS_SEED from the environment, else a new one. */
export function stressSeed(env = process.env) {
  const s = env.STRESS_SEED;
  if (s !== undefined && s !== '') {
    if (!/^\d{1,10}$/.test(s)) throw new Error('STRESS_SEED must be a whole number');
    return Number(s) >>> 0;
  }
  return (Date.now() ^ Math.floor(Math.random() * 2 ** 31)) >>> 0;
}

/** A small, fast, seeded generator (mulberry32) with helpers for picking test inputs. */
export function makeRng(seed) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)); // lo..hi, both included
  const pick = (list) => list[int(0, list.length - 1)];
  const big = (lo, hi) => {
    // A BigInt in lo..hi (both included), even for ranges past 2^53.
    lo = BigInt(lo); hi = BigInt(hi);
    if (hi < lo) throw new RangeError('hi < lo');
    const span = hi - lo + 1n;
    let r = 0n;
    for (let i = 0; i < 3; i++) r = (r << 32n) | BigInt(Math.floor(next() * 4294967296));
    return lo + (r % span);
  };
  // An amount that often lands on an edge: 0, 1, the exact balance, one more, the u64 maximum, ...
  // Never above the u64 maximum: a uint64 field can't hold it (2^64 would be sent as 0 and fail as "send more
  // than 0" while the model expects "insufficient balance": seed 1610430741, 2026-12-09).
  const edgeAmount = (balance) => {
    const b = BigInt(balance);
    return pick([
      0n, 1n, 2n, 9999n, 10000n, 10001n, b, b < U64_MAX ? b + 1n : U64_MAX, b > 0n ? b - 1n : 0n, b / 2n, U64_MAX, U64_MAX - 1n,
      b > 0n ? big(1n, b) : 1n, b > 0n ? big(1n, b) : 1n, b > 0n ? big(1n, b) : 1n,
    ]);
  };
  return { next, int, pick, big, edgeAmount, seed: seed >>> 0 };
}

export { U64_MAX };
