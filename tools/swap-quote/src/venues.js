// Known venues and tokens, the demo market, and loading every venue for a set of tokens.
//
// Mainnet addresses and entry points were read from the chain itself on 2026-12-05
// (contract_meta_store.get_contract_meta and chain.read_contract; see
// test/fixtures/mainnet-2026-12-05.json). KoinDX's periphery address is also in KoinDX's own
// SDK (github.com/koindx/v2-sdk, src/addresses.ts).

import { base58Encode } from './proto.js';
import { readAfpPool, readBook, readKoindxPair, readMarkets, tokenInfo } from './chain.js';

export const MAINNET = Object.freeze({
  id: 'mainnet',
  label: 'Koinos mainnet',
  nodes: Object.freeze(['https://api.koinos.io', 'https://api.koinosblocks.com']),
  tokens: Object.freeze([
    Object.freeze({ address: '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK', symbol: 'KOIN' }),
    Object.freeze({ address: '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq', symbol: 'VHP' }),
    Object.freeze({ address: '12VoHz41a4HtfiyhTWbg9RXqGMRbYk6pXh', symbol: 'vUSDT' }),
    Object.freeze({ address: '1N8iYrYEJdCVK1rhbqv3qZUzHcpoeKmFnj', symbol: 'vUSDC' }),
    Object.freeze({ address: '1Tf1QKv3gVYLjq34yURSHw5ErTYbFjqTG', symbol: 'vETH' }),
  ]),
  afp: Object.freeze({ contract: '17JXKTCKbhAemkUnU7414frEXBj2X6DebR' }),
  koindx: Object.freeze({
    periphery: '17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s',
    feeBps: 25,
    // get_pair takes these names instead of the addresses for the two system tokens
    names: Object.freeze({ '19GYjDBVXU7keLbYvMLazsGQn3GTWHjHkK': 'koin', '12Y5vW6gk8GceH53YfRkRre2Rrcsgw7Naq': 'vhp' }),
  }),
  tradekoinos: Object.freeze({ contract: '1Bke72aGbpq4brDY3m1UQxRCGBB9GPTJQz', priceScale: 100000000n, decimals: 8 }),
});

// Reads every A Few Pools pool, KoinDX pair and Trade Koinos market among `tokens` (addresses).
// Returns { venues, tokens: { address: { symbol, decimals } }, problems: [text] }.
// A venue that cannot be read is left out and named in problems; it never stops the others.
export async function loadVenues(call, network, tokens) {
  const problems = [];
  const info = {};
  await Promise.all(tokens.map(async (t) => {
    try {
      info[t] = await tokenInfo(call, t);
    } catch (e) {
      problems.push(`token ${t}: ${String(e.message || e).slice(0, 120)}`);
    }
  }));
  const known = tokens.filter((t) => info[t]);
  const venues = [];
  const pairs = [];
  for (let i = 0; i < known.length; i++) for (let j = i + 1; j < known.length; j++) pairs.push([known[i], known[j]]);
  if (network.afp) {
    await Promise.all(pairs.map(async ([a, b]) => {
      try {
        const v = await readAfpPool(call, { contract: network.afp.contract, tokenA: a, tokenB: b });
        if (v && v.reserveA > 0n && v.reserveB > 0n) venues.push(v);
      } catch (e) {
        problems.push(`A Few Pools ${info[a].symbol}/${info[b].symbol}: ${String(e.message || e).slice(0, 120)}`);
      }
    }));
  }
  if (network.koindx) {
    await Promise.all(pairs.map(async ([a, b]) => {
      try {
        const v = await readKoindxPair(call, { periphery: network.koindx.periphery, tokenA: a, tokenB: b, names: network.koindx.names, feeBps: network.koindx.feeBps });
        if (v && v.reserveA > 0n && v.reserveB > 0n) venues.push(v);
      } catch (e) {
        problems.push(`KoinDX ${info[a].symbol}/${info[b].symbol}: ${String(e.message || e).slice(0, 120)}`);
      }
    }));
  }
  if (network.tradekoinos) {
    const tk = network.tradekoinos;
    try {
      const markets = (await readMarkets(call, tk.contract)).filter((m) => info[m.base] && info[m.quote]
        // the price scale was only checked with tokens of this many decimals: skip others, never guess
        && info[m.base].decimals === tk.decimals && info[m.quote].decimals === tk.decimals);
      await Promise.all(markets.map(async (m) => {
        try {
          const book = await readBook(call, { contract: tk.contract, market: m, priceScale: tk.priceScale });
          if (book.asks.length || book.bids.length) venues.push(book);
        } catch (e) {
          problems.push(`Trade Koinos market ${m.marketId}: ${String(e.message || e).slice(0, 120)}`);
        }
      }));
    } catch (e) {
      problems.push(`Trade Koinos: ${String(e.message || e).slice(0, 120)}`);
    }
  }
  venues.sort((x, y) => (x.id < y.id ? -1 : 1));
  return { venues, tokens: info, problems };
}

// ---- demo market: made-up numbers so anyone can try routing without a wallet or a node ----

const demoAddress = (n) => base58Encode(Uint8Array.from([0, ...Array(19).fill(0xde), n, 0, 0, 0, 0]));
const E8 = 100000000n;
const whole = (n) => BigInt(Math.round(n * 1e8)); // whole tokens -> raw units (8 decimals)

export const DEMO_TOKENS = Object.freeze([
  Object.freeze({ address: demoAddress(1), symbol: 'KOIN', decimals: 8 }),
  Object.freeze({ address: demoAddress(2), symbol: 'USDT', decimals: 8 }),
  Object.freeze({ address: demoAddress(3), symbol: 'ETH', decimals: 8 }),
  Object.freeze({ address: demoAddress(4), symbol: 'VHP', decimals: 8 }),
]);

export function demoVenues() {
  const [KOIN, USDT, ETH, VHP] = DEMO_TOKENS.map((t) => t.address);
  const pool = (id, venue, model, feeBps, tokenA, tokenB, a, b) => ({
    id, kind: 'cpmm', venue, model, feeBps, address: demoAddress(10 + Number(id.slice(-1))), tokenA, tokenB, reserveA: whole(a), reserveB: whole(b),
  });
  return [
    pool('demo-pool-1', 'demo-dex-a', 'uniswap-v2', 25, KOIN, USDT, 500000, 7500),
    pool('demo-pool-2', 'demo-dex-b', 'fee-first', 30, KOIN, USDT, 100000, 1520),
    pool('demo-pool-3', 'demo-dex-a', 'uniswap-v2', 25, KOIN, ETH, 300000, 1.5),
    pool('demo-pool-4', 'demo-dex-a', 'uniswap-v2', 25, ETH, USDT, 2, 6050),
    pool('demo-pool-5', 'demo-dex-b', 'fee-first', 30, KOIN, VHP, 200000, 205000),
    {
      id: 'demo-book-6',
      kind: 'orderbook',
      venue: 'demo-book',
      address: demoAddress(16),
      marketId: 1n,
      base: KOIN,
      quote: USDT,
      priceScale: E8,
      minBaseAmount: E8,
      asks: [
        { id: 'a1', price: 1510000n, remaining: whole(10000) },
        { id: 'a2', price: 1530000n, remaining: whole(50000) },
      ],
      bids: [
        { id: 'b1', price: 1490000n, remaining: whole(20000) },
        { id: 'b2', price: 1470000n, remaining: whole(40000) },
      ],
      exact: false,
    },
  ];
}
