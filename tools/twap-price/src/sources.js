// Real Koinos pools that keep a time-weighted price today, so people can pick one instead of typing addresses.
//
// kind:
//  - 'standard'    : the contract has get_price_observation (standards/twap-price). None on mainnet yet.
//  - 'a-few-pools' : an A Few Pools pool (v2 or later) with get_oracle, the same running totals as the standard's
//                    fields 1 to 5; tokens and reserves come from its get_pool. See readAfpObservation in read.js.
//
// A Few Pools (https://afewpools.com) pool contract, live on mainnet since 2026-11-29, with get_oracle since v2
// (v3 on mainnet since 2026-12-03). Pairs from its own site settings (js/pools-config.js, A-Few-Pools commit
// 8a65feb0). Token addresses and decimals match site/token-list/mainnet.json (a test checks).
//
// A Few Pools' owner upgrades its contract from time to time. An upgrade that changed get_oracle or get_pool would
// make reads fail with an error (never a wrong price); the e2e test pins the version it checks against.
//
// KoinDX pairs are not here: they don't keep running price totals (only reserves), so there is no fair average to
// read from them yet.

export const AFP_POOL_CONTRACT = '17JXKTCKbhAemkUnU7414frEXBj2X6DebR';

export const TOKENS = Object.freeze({
  KOIN: Object.freeze({ symbol: 'KOIN', address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', decimals: 8 }),
  vETH: Object.freeze({ symbol: 'vETH', address: '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG', decimals: 8 }),
  vUSDT: Object.freeze({ symbol: 'vUSDT', address: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh', decimals: 8 }),
  vUSDC: Object.freeze({ symbol: 'vUSDC', address: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj', decimals: 8 }),
});

const afp = (base, quote) => Object.freeze({
  id: `afp-${base}-${quote}`.toLowerCase(),
  label: `${base} priced in ${quote} (A Few Pools)`,
  network: 'mainnet',
  kind: 'a-few-pools',
  contract: AFP_POOL_CONTRACT,
  base: TOKENS[base],
  quote: TOKENS[quote],
  site: 'https://afewpools.com',
});

// base = the token being priced, quote = what it is priced in. Shown in this order.
export const KNOWN_FEEDS = Object.freeze([
  afp('KOIN', 'vUSDT'),
  afp('KOIN', 'vUSDC'),
  afp('KOIN', 'vETH'),
  afp('vETH', 'vUSDT'),
  afp('vETH', 'vUSDC'),
  afp('vUSDT', 'vUSDC'),
]);

export const findFeed = (id) => KNOWN_FEEDS.find((f) => f.id === id) ?? null;
