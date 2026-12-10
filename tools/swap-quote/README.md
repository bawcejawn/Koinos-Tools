# Swap and quote: reference library

Find the best way to swap one Koinos token for another across KoinDX pools, order books like Trade Koinos
and other pools, and write it down in the shared [swap quote standard](../../standards/swap-quote/).

- **Website:** https://bawcejawn.github.io/Koinos-Tools/swap-quote/ (demo mode with made-up pools, and live
  mainnet prices; read only)
- **Code:** [`src/`](src/), plain ES modules with no dependencies, the same in Node and the browser.

| File | What it does |
|---|---|
| [`amm.js`](src/amm.js) | Constant-product pool math (`uniswap-v2` for KoinDX, `fee-first`), in BigInt, refusing what the contract refuses. |
| [`orderbook.js`](src/orderbook.js) | What a market order gets from an order book, best price first. |
| [`router.js`](src/router.js) | `bestRoute(venues, tokenIn, tokenOut, amountIn, options)`: routes up to 3 hops, split across up to 3 routes. |
| [`quote.js`](src/quote.js) | `buildQuote` and `validateQuote`: the shared quote format. |
| [`chain.js`](src/chain.js) | Read-only reads of KoinDX pairs and Trade Koinos books from a node, with time limits and failover. |
| [`venues.js`](src/venues.js) | Mainnet addresses, `loadVenues`, and the demo market. |
| [`format.js`](src/format.js) | Amounts to and from text, routes in plain words, and `priceWarning(quote)`: "this swap moves the price 12%" before signing, with `confirm` at 5% or more (item 94). |

```js
import { MAINNET, rpc, loadVenues, bestRoute, buildQuote, validateQuote } from './src/index.js';

const call = rpc(MAINNET.nodes);
const tokens = MAINNET.tokens.map((t) => t.address);
const { venues, tokens: info } = await loadVenues(call, MAINNET, tokens);
const [KOIN, , VUSDT] = tokens;
const best = bestRoute(venues, KOIN, VUSDT, 100n * 10n ** 8n);          // 100 KOIN, in whole units
const quote = buildQuote(best, { tokenIn: info[KOIN], tokenOut: info[VUSDT], network: 'mainnet', slippageBps: 50 });
validateQuote(quote); // [] when valid
```

## Safety

- Read only. Nothing here signs or sends a transaction, or asks for a key. A wallet turns a quote into
  calls and the person signs in their own wallet (see "Running a quote" in the standard).
- No aggregator fee, anywhere.
- Every venue's tokens are checked against the tokens asked for; a pair that reports other tokens is refused.
- Order book quotes are always marked as estimates and are left out unless `includeEstimates` is set.
- Every amount is a 64-bit whole number; the math refuses overflow and empty pools instead of guessing.

## Tests

- `npm test` runs the fast tests: the pool math against **KoinDX's own answers recorded from mainnet**
  ([fixture](test/fixtures/mainnet-2026-12-05.json)), thousands of random cases, the router, the quote
  checks, and reading the recorded mainnet pools and order book.
- `npm run test:swap-quote` (needs Docker) starts the local test chain, deploys a real pool contract and
  makes real swaps: one pool, two hops, and a split. Each pays **exactly** the quoted amount, and a quote
  whose price moved past its limit is refused with nothing moved. Then it opens the web page in a real
  browser, in demo and live mode (live mode answered from the recorded mainnet answers).

The pool contract used there is A Few Pools' (`bawcejawn/A-Few-Pools`, `contracts/pool`), used with its
owner's permission as a test fixture only: the test downloads it at a pinned commit and checks its SHA-256
fingerprint. It is not part of this repo and keeps its own license (all rights reserved).
