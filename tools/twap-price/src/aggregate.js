// One fair price from many pools, for apps and bots that read prices off chain (standard section "Off-chain readers").
// Rules: a pool holding too little is ignored; each pool counts as much as the money in it (a weighted median, so
// one pool can't pull the result far); a pool far from the first median is dropped and the median taken again;
// `thin` tells callers that act on the price (alerts, bots) to hold back.
//
// Provenance: weightedMedian() and the floor / outlier / thin rules come from js/koinprice.js in A Few Pools
// (github.com/bawcejawn/A-Few-Pools, commit d85bee9c9fb6d6d5ac883615d56756d09e369b58), released by its copyright
// holder under MIT for this repo. Token addresses, A Few Pools' own pools and the chain reading were left out:
// here the caller supplies the prices.

export const DEFAULTS = Object.freeze({
  minWeight: 100, // a pool holding less than this (in the common unit, e.g. dollars, both sides) is ignored
  outlierPct: 15, // a pool this far from the first median is dropped
  thinWeight: 500, // less than this in total, or only one pool left, means thin
});

// sources: [{ price, weight }]. The price where half the weight is below and half above. 0 when there is none.
export function weightedMedian(sources) {
  const s = (sources || [])
    .filter((x) => x && x.price > 0 && x.weight > 0 && Number.isFinite(x.price) && Number.isFinite(x.weight))
    .sort((a, b) => a.price - b.price);
  if (!s.length) return 0;
  const total = s.reduce((a, x) => a + x.weight, 0);
  let cum = 0;
  for (let i = 0; i < s.length; i++) {
    cum += s[i].weight;
    if (cum * 2 > total) return s[i].price;
    if (cum * 2 === total) return i + 1 < s.length ? (s[i].price + s[i + 1].price) / 2 : s[i].price;
  }
  return s[s.length - 1].price;
}

// pools: [{ id, label, price, weight }] where price is the same quote in every row (e.g. KOIN in USD, as a
// number; ideally each pool's time-weighted average) and weight is the money in the pool in one common unit.
// Returns { price, weight, used, thin, sources: [{ id, label, price, weight, used, why }] } or null.
export function aggregate(pools, options = {}) {
  const { minWeight, outlierPct, thinWeight } = { ...DEFAULTS, ...options };
  const all = (pools || [])
    .filter((p) => p && Number.isFinite(p.price) && p.price > 0 && Number.isFinite(p.weight) && p.weight >= 0)
    .map((p) => ({ id: String(p.id ?? ''), label: String(p.label ?? p.id ?? ''), price: p.price, weight: p.weight, why: '' }));
  for (const s of all) if (s.weight < minWeight) s.why = 'too little money in it';
  let use = all.filter((s) => !s.why);
  const first = weightedMedian(use);
  if (!(first > 0)) return null;
  for (const s of use) if (Math.abs(s.price / first - 1) * 100 > outlierPct) s.why = `more than ${outlierPct}% from the others`;
  if (use.every((s) => s.why)) {
    // all far apart (e.g. two equal pools 30% apart): keep the one nearest the median
    const near = use.reduce((a, s) => (Math.abs(s.price - first) < Math.abs(a.price - first) ? s : a), use[0]);
    near.why = '';
  }
  use = use.filter((s) => !s.why);
  const price = weightedMedian(use);
  if (!(price > 0)) return null;
  const weight = use.reduce((a, s) => a + s.weight, 0);
  return {
    price,
    weight,
    used: use.length,
    thin: use.length < 2 || weight < thinWeight,
    sources: all.map((s) => ({ ...s, used: !s.why })),
  };
}
