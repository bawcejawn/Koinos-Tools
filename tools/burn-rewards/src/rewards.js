// Burn and block reward math: what burning KOIN for VHP (Virtual Hash Power) and producing blocks
// earns, from the chain's own live numbers. One ES module, no dependencies, Node and browser.
// All amounts are BigInt satoshi (100,000,000 = 1 KOIN or 1 VHP).
//
// What the Koinos Proof-of-Burn contract does for every block (koinos-contracts-as, contracts/pob):
//   virtual supply  = KOIN supply + VHP supply
//   new KOIN        = virtual supply x inflation rate / blocks per year
//   with the Koinos Fund: half of the new KOIN goes to the producer, half to the fund;
//   without it: all of it goes to the producer.
//   VHP turned back = virtual supply x target burn percent / blocks per year: this much of the
//   producer's VHP is burned and the same amount of KOIN is minted to them.
// Rates are parts per million (1,000,000 = 100%). blocks per year = 31,536,000,000 ms / block interval.

export const PPM = 1_000_000n;
export const SATOSHI = 100_000_000n;
export const YEAR_MS = 31_536_000_000n;
export const DAY_MS = 86_400_000n;

/** A long time in the words people use: "70 days", "about 4 and a half months", "about 2 years". ms is a number of at least a day. */
export function longTime(ms) {
  const days = ms / Number(DAY_MS);
  if (days < 90) return `${Math.round(days)} days`;
  const months = days / (365 / 12);
  const [n, unit] = months < 23.75 ? [months, 'months'] : [months / 12, 'years'];
  const halves = Math.round(n * 2);
  return `${Math.floor(halves / 2)}${halves % 2 ? ' and a half' : ''} ${unit}`;
}
// Shares are kept as fractions with this many decimal digits (so small holders don't round to 0).
const SCALE = 10n ** 18n;

const big = (name, v) => {
  if (typeof v !== 'bigint' || v < 0n) throw new TypeError(`${name} must be a BigInt of at least 0`);
  return v;
};

/**
 * Did the newest blocks pay the Koinos Fund? true when a block minted KOIN to an address other than
 * the block's producer, false when blocks minted only to their producer, null when no block minted.
 */
export function fundFromBlocks(blocks) {
  let sawMint = false;
  for (const b of blocks ?? []) {
    for (const m of b.minted ?? []) {
      sawMint = true;
      if (m.address && m.address !== b.signer) return true;
    }
  }
  return sawMint ? false : null;
}

/**
 * Network-wide numbers from what chain.js reads.
 * input: { koinSupply, vhpSupply, params: { inflationRate, burnPercent, blockIntervalMs }, fund,
 *          producers: [{ vhp }] }
 */
export function networkNumbers({ koinSupply, vhpSupply, params, fund, producers = [] }) {
  big('koinSupply', koinSupply);
  big('vhpSupply', vhpSupply);
  const interval = big('blockIntervalMs', params.blockIntervalMs);
  if (interval === 0n) throw new RangeError('block interval must be more than 0');
  const virtualSupply = koinSupply + vhpSupply;
  const blocksPerYear = YEAR_MS / interval;
  const blocksPerDay = DAY_MS / interval;
  const newPerBlock = (virtualSupply * big('inflationRate', params.inflationRate) / PPM) / blocksPerYear;
  const producerPerBlock = fund ? newPerBlock / 2n : newPerBlock;
  const fundPerBlock = newPerBlock - producerPerBlock;
  const vhpBackPerBlock = (virtualSupply * big('burnPercent', params.burnPercent)) / (blocksPerYear * PPM);
  // VHP that is actually producing blocks: the producers seen in the newest blocks. Falls back to all
  // VHP when no producer is known (then estimates are on the low side).
  const seen = producers.reduce((sum, p) => sum + big('producer vhp', p.vhp), 0n);
  const producingVhp = seen > 0n ? seen : vhpSupply;
  const perYear = (x) => x * blocksPerYear;
  return {
    virtualSupply,
    blocksPerYear,
    blocksPerDay,
    fund: Boolean(fund),
    newPerBlock,
    producerPerBlock,
    fundPerBlock,
    vhpBackPerBlock,
    newPerYear: perYear(newPerBlock),
    producerPerYear: perYear(producerPerBlock),
    // Share of all KOIN+VHP that is VHP now, and the contract's target (both ppm).
    burnedPpm: virtualSupply > 0n ? (vhpSupply * PPM) / virtualSupply : 0n,
    targetBurnPpm: params.burnPercent,
    producingVhp,
    producingKnown: seen > 0n,
    // Yearly reward on producing VHP, before pool fees (ppm). Above the burn target this falls.
    yieldPpm: producingVhp > 0n ? (perYear(producerPerBlock) * PPM) / producingVhp : 0n,
    // Share of producing VHP turned back into KOIN in a year (ppm; can be over 100%).
    vhpBackPpm: producingVhp > 0n ? (perYear(vhpBackPerBlock) * PPM) / producingVhp : 0n,
  };
}

/**
 * What one wallet (or pool share) can expect.
 * net: networkNumbers(); vhp: VHP already held; burn: more KOIN to burn now;
 * counted: true when the wallet's VHP is already in net.producingVhp (it produced a recent block);
 * feePpm: a pool's fee (0 when producing yourself).
 */
export function estimate(net, { vhp = 0n, burn = 0n, counted = false, feePpm = 0n } = {}) {
  big('vhp', vhp);
  big('burn', burn);
  big('fee', feePpm);
  if (feePpm > PPM) throw new RangeError('a fee can be at most 100%');
  const mine = vhp + burn;
  const producing = net.producingVhp - (counted ? vhp : 0n) + mine;
  if (mine === 0n || producing === 0n) {
    return { mine, shareScaled: 0n, sharePpm: 0n, blocksPerDay: 0, msBetweenBlocks: null, rewardPerYear: 0n, rewardFirstYear: 0n, rewardPerDay: 0n, yieldPpm: 0n, vhpBackPerYear: 0n, msToHalfBack: null, manaLost: burn };
  }
  const shareScaled = (mine * SCALE) / producing;
  const keep = PPM - feePpm;
  const rewardPerYear = (net.producerPerYear * shareScaled / SCALE) * keep / PPM;
  const backPerYearRaw = (net.vhpBackPerBlock * net.blocksPerYear * shareScaled) / SCALE;
  const vhpBackPerYear = backPerYearRaw < mine ? backPerYearRaw : mine;
  const blocksPerDay = Number((net.blocksPerDay * shareScaled * 1000n) / SCALE) / 1000;
  const intervalMs = Number(YEAR_MS / net.blocksPerYear);
  // VHP turns back in proportion to what is left (a steady share each block), so half of it is back
  // after ln 2 / yearly rate. Burning again keeps it topped up.
  const backRate = Number(backPerYearRaw) / Number(mine);
  // Burned once and never again, the VHP shrinks all year, so it earns less than rewardPerYear: the average of
  // e^(-rate x time) over one year.
  const leftOnAverage = backRate > 0 ? (1 - Math.exp(-backRate)) / backRate : 1;
  const rewardFirstYear = (rewardPerYear * BigInt(Math.round(leftOnAverage * 1e9))) / 1_000_000_000n;
  return {
    mine,
    shareScaled,
    sharePpm: (shareScaled * PPM) / SCALE,
    blocksPerDay,
    msBetweenBlocks: Math.round(intervalMs * Number(SCALE) / Number(shareScaled)),
    rewardPerYear, // only when what turns back is burned again all year
    rewardFirstYear, // when nothing is burned again
    rewardPerDay: rewardPerYear / 365n,
    yieldPpm: (rewardPerYear * PPM) / mine,
    vhpBackPerYear,
    msToHalfBack: backRate > 0 ? Math.round((Math.LN2 / backRate) * Number(YEAR_MS)) : null,
    manaLost: burn,
  };
}

/**
 * Checks the formula against what real blocks did: for each recent block with a KOIN mint, compares
 * what its producer got (KOIN minted to them) with producerPerBlock + vhpBackPerBlock. Supplies grow a
 * little every block, so a match within 1% counts. Returns { checked, matched, worst: { height, got,
 * expected } | null }.
 */
export function checkBlocks(net, blocks, { tolerancePpm = 10_000n } = {}) {
  const expected = net.producerPerBlock + net.vhpBackPerBlock;
  let checked = 0;
  let matched = 0;
  let worst = null;
  let worstDiff = -1n;
  for (const b of blocks ?? []) {
    const got = (b.minted ?? []).filter((m) => m.address === b.signer).reduce((s, m) => s + m.value, 0n);
    if (got === 0n) continue;
    checked += 1;
    const diff = got > expected ? got - expected : expected - got;
    if (expected > 0n && diff * PPM <= expected * tolerancePpm) matched += 1;
    if (diff > worstDiff) {
      worstDiff = diff;
      worst = { height: b.height, got, expected };
    }
  }
  return { checked, matched, worst };
}

// 39221n -> "3.92%" (ppm as a percent, 2 digits).
export function formatPpm(ppm, digits = 2) {
  const n = Number(ppm) / 10_000;
  return `${n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}%`;
}

// Inflation rate (ppm per block, compounded every block) -> the yearly rate it gives (ppm), the way
// the contract's comment explains it: (1 + x / blocks)^blocks - 1.
export function compoundedPpm(ratePpm, blocksPerYear) {
  const x = Number(ratePpm) / 1e6;
  const n = Number(blocksPerYear);
  return BigInt(Math.round((Math.expm1(n * Math.log1p(x / n))) * 1e6));
}
