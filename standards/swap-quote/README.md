# Koinos swap quote standard, version 1

**Status:** draft for community comment, 2026-12-05. **License:** MIT.
**Reference library:** [tools/swap-quote](../../tools/swap-quote/). **Try it:** https://koinos-tools.pages.dev/swap-quote/

## In plain words

Koinos has several places to swap tokens: KoinDX pools, the Trade Koinos order book, and new pools as they
launch. Each has its own contracts and math. This standard is one shared way to write down **a quote**: what
you give, what you get, the least you will accept, and the exact steps (which pool or order book, in what
order, with what amounts). Any wallet, aggregator or app can make one, read one, check one and show it to the
person before they sign.

It also says how to **price** a step on each kind of venue, so two apps reading the same chain state get the
same answer to the last unit.

## What is not in it

- **No fee for the aggregator.** A quote is what the venues pay. An app that charges must show its fee as its
  own line, outside the quote.
- **No transaction format.** How a wallet turns a quote into contract calls depends on each venue's contracts
  (see "Running a quote"). Signing always happens in the person's own wallet.
- **No time-weighted prices.** For a fair price that one trade cannot move, see the
  [open price feed standard](../twap-price/) (item 14). A quote is about what you can trade right now.

## The quote object

JSON. Every amount is a whole number of the token's smallest unit (amount × 10^decimals), written as a
decimal **string** so no precision is lost. Addresses are Koinos base58 addresses.

| Field | Type | Meaning |
|---|---|---|
| `standard` | `"koinos-swap-quote"` | Always this. |
| `version` | `1` | This version. |
| `network` | string | `"mainnet"`, `"harbinger"`, `"local"`, `"demo"`, or a chain id. |
| `tokenIn`, `tokenOut` | `{ address, decimals, symbol? }` | The two tokens. `symbol` is display text only: never trust it to identify a token. |
| `amountIn` | amount | What the person gives. |
| `amountOut` | amount | What the routes pay, added up. |
| `minAmountOut` | amount | The least the person accepts: the routes' `minAmountOut`, added up. |
| `slippageBps` | integer 0 to 5000 | How far the price may move (in 1/100 of a percent) before the swap must be refused. |
| `priceImpactBps` | integer 0 to 10000, or `null` | How much less than the current mid price this pays, **fees included**, rounded up. `null` if a venue has no mid price. |
| `exact` | boolean | `true` only if every leg is exact (see "Exact and estimate"). |
| `routes` | 1 to 8 routes | The amount may be split across routes. They run **in this order**. |
| `basis` | `{ blockHeight, readAt }` | The chain state the quote was priced on: block height (string, or `null` for demo data) and the time it was read (ISO 8601). |
| `expiresAt` | ISO 8601 | After this, get a new quote. At most 10 minutes after `readAt`; 30 seconds is the default. |

A **route**: `{ amountIn, amountOut, minAmountOut, legs }`, with 1 to 4 legs.
`minAmountOut` = floor(`amountOut` × (10000 − `slippageBps`) / 10000).

A **leg** (one swap on one venue):

| Field | Meaning |
|---|---|
| `venue` | Short lowercase name: `afp` (A Few Pools), `koindx`, `tradekoinos`, or the venue's own name. |
| `kind` | `cpmm` (constant-product pool) or `orderbook`. |
| `contract` | The pool or order book contract the leg trades with. |
| `tokenIn`, `tokenOut` | The two tokens of this step. |
| `amountIn`, `amountOut` | Amounts of this step. |
| `exact` | See below. Always `false` for `orderbook`. |
| `model`, `feeBps` | `cpmm` only: the pricing model and the pool's fee. |
| `market` | `orderbook` only: the market number, as a string. |

### Rules a valid quote follows

1. `tokenIn` ≠ `tokenOut`; every amount is a whole number that fits in 64 bits; `amountIn` > 0.
2. The routes' `amountIn`, `amountOut` and `minAmountOut` each add up to the quote's.
3. In each route, the first leg's `tokenIn` is the quote's `tokenIn`, each leg's `tokenIn` and `amountIn`
   are the previous leg's `tokenOut` and `amountOut`, and the last leg's `tokenOut` and `amountOut` are the
   quote's `tokenOut` and the route's `amountOut`. A route never goes back to a token it already held.
4. Each route's `minAmountOut` follows the formula above, exactly.
5. Every route's and leg's `amountIn` and `amountOut` are more than 0.
6. `readAt` and `expiresAt` are full ISO 8601 times (like `2026-12-05T06:10:00Z`); `expiresAt` is after
   `readAt`, by at most 10 minutes, and `readAt` is not in the future.

`validateQuote(quote, { now })` in the reference library checks all of these and returns the problems in
plain words. A wallet should run it (or its own equivalent) on any quote it did not make itself.

## Pricing each venue

Routes run one after another, and each leg is priced on the venue **as the earlier legs left it**. Two
routes through the same pool are priced honestly that way.

### Constant-product pools (`kind: "cpmm"`)

All math is whole numbers, rounding down unless it says otherwise. `rIn`, `rOut`: the pool's reserves of the
token going in and coming out. `x`: amount in. `f`: `feeBps`.

| `model` | Amount out | Used by |
|---|---|---|
| `uniswap-v2` | floor(x·(10000−f)·rOut / (rIn·10000 + x·(10000−f))) | KoinDX (f = 25) |
| `fee-first` | fee = ceil(x·f/10000); y = x − fee; floor(y·rOut / (rIn + y)) | A Few Pools' pool contract |

- A leg that would pay 0, or the pool's whole reserve, is refused.
- `uniswap-v2` also refuses when a step of the formula needs more than 128 bits, as KoinDX does
  ("could not multiply"). These rules were checked against KoinDX's own `get_amount_out` and
  `get_amount_in` on mainnet ([recorded answers](../../tools/swap-quote/test/fixtures/mainnet-2026-12-05.json)).
- For exact-out: `uniswap-v2` uses floor(rIn·out·10000 / ((rOut−out)·(10000−f))) + 1 (KoinDX's
  `get_amount_in`); other models use the least amount in that pays at least `out`.
- After a `fee-first` swap, the part of the fee that goes to the pool owner (`ownerShareBps` of the fee)
  leaves the pool; the rest stays in the reserves.

**Reading KoinDX pools on chain** (all read-only `chain.read_contract` calls):

1. Periphery `17e1q6Fh5RgnuA8K7v4KvXXH4k9qHgsT5s` (mainnet), `get_pair` (`0xefdc45c1`) with
   `tokenA`, `tokenB` as **strings**. KOIN is `"koin"` and VHP is `"vhp"`; other tokens are their address.
   An empty result means no pair.
2. On the pair contract: `get_tokens` (`0x7d5b5ed7`) gives `token_a`, `token_b`, and `get_reserves`
   (`0x6d0c5abf`) gives `reserveA`, `reserveB` (fields 2 and 3) **in that token order**. The order is the
   pair's own, not the order you asked in: always read `get_tokens`, and refuse a pair whose tokens are not
   the two you asked for.

### Order books (`kind: "orderbook"`)

A market order takes the resting orders, best price first: the highest bids when selling the base token,
the lowest asks when buying it. Prices are whole numbers: quote amount = base amount × price / priceScale.

On **Trade Koinos** (`1Bke72aGbpq4brDY3m1UQxRCGBB9GPTJQz`): `get_markets` (`0xaf7aee93`) lists the
markets (field 1 id, 2 base token, 3 quote token, 4 smallest order in base units); `get_orderbook`
(`0x453f3fab`, arguments 1 market id, 2 how many) returns bids (field 1) and asks (field 2), each order
with 1 id, 4 price, 6 amount left in base units. priceScale is 10^8; this was checked against a real trade
between two 8-decimal tokens only, so markets with other decimals are left out.

The contract's rounding and fees for a taker are not published, so **every order book leg is an estimate**
(`exact: false`). A wallet should say so, and never treat an estimate as a promise.

## Exact and estimate

A leg is **exact** when the quote uses the same integer math the venue's contract uses, so the amount out is
what the chain will pay if nothing changes before the swap. A quote is exact only if every leg is. Apps
should prefer exact routes and show estimates as such. The reference router leaves estimates out unless asked
(`includeEstimates`).

## Running a quote (for wallets)

1. Check the quote (`validateQuote`), and that `network` is the chain the wallet is on.
2. Refuse it after `expiresAt`, or if `basis.readAt` is in the future.
3. A quote made by someone else **must** be priced again from the chain (or replaced by the wallet's own
   quote) right before the signing screen. The checks above cannot see a quote whose `amountOut` was set
   low on purpose, with a loose minimum to match, which would let someone trade around the swap.
4. Show the person, in plain words: what they give, the least they get (`minAmountOut`), the price impact,
   each step, and whether it is an estimate. At a `priceImpactBps` of 100 (1%) or more, say so as a warning
   ("you get 12% less than the current price"); at 500 (5%) or more, ask the person to confirm before the signing screen.
   When `priceImpactBps` is null, say the impact is unknown. The reference library's `priceWarning(quote)` gives
   this in plain words (`level`, `text`, `confirm`).
5. Build the calls for each route in order, approving exactly each amount if the pool pulls tokens with an
   allowance (never an unlimited approval). Guard each route with its `minAmountOut`:
   - Prefer the venue's own multi-hop call, which passes on what each hop really paid: KoinDX
     `swap_tokens_in` takes `amountIn`, `amountOutMin` (the route's `minAmountOut`) and the route's `path`.
   - Where each hop is its own call, the next hop spends a fixed amount. So guard every middle hop with
     `min_out` = that leg's `amountOut`, and the last hop with the route's `minAmountOut`. Otherwise a hop
     that paid less would let the next hop take the difference from tokens the person already held.
6. Sign in the person's own wallet. If the price moved too far, the venue refuses and nothing moves.

The local chain test in [tools/swap-quote/e2e](../../tools/swap-quote/e2e/) runs real quotes this way on a
real pool contract: one-pool, two-hop and split routes pay exactly `amountOut`, and a quote whose price
moved past its limit is refused with no tokens moved.

## Examples

- [mainnet-koindx-quote.json](examples/mainnet-koindx-quote.json): 100 KOIN to vUSDT on KoinDX at block
  41648619, split across the direct pool and a route through vUSDC.
- [split-quote.json](examples/split-quote.json): a big demo swap split across three routes.
- [estimate-with-order-book.json](examples/estimate-with-order-book.json): a demo quote that uses an order
  book, so it is an estimate.

The tests check that every example passes `validateQuote`.

## Prior art

- [KoinDX v2 SDK](https://github.com/koindx/v2-sdk) (its package says MIT): KoinDX's pair and periphery
  ABIs and pool math. This standard reads the same contracts; no SDK code is copied.
- Trade Koinos publishes its order book ABI on chain (read with `contract_meta_store.get_contract_meta`).
- A Few Pools' routing and order-book watch informed the design (routes up to 3 hops, splitting, "a
  one-sided pool can show a price nobody can trade at"); no code was copied.
- Uniswap v2's constant-product formula is the public origin of the `uniswap-v2` model.

## Changes to this standard

New venue kinds or models are added in a new minor section with test vectors read from the chain. A change
that makes old quotes invalid needs version 2.
