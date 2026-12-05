---
title: Open Price Feed (time-weighted average price)
version: 1 (draft)
description: One read method that lets any contract or app get a fair, time-weighted price from a Koinos DEX pool
authors: Koinos Tools contributors
status: Draft
license: MIT
---

# Open Price Feed v1 (draft)

Plain summary: a pool keeps two running totals, "price times seconds", one for each direction. Anyone reads them
twice, some time apart, and divides the difference by the seconds in between. The result is the pool's average
price over that time. A trade that pushes the price for a few seconds barely changes a 30-minute average, so a
contract that uses the average can't be fooled cheaply.

The format follows the [Koinos Contract Standards template](https://github.com/koinos/koinos-contract-standards),
so it can be proposed there once it has been used.

Files in this folder:

| File | What it is |
|---|---|
| [`price-feed.proto`](price-feed.proto) | The messages, field by field |
| [`abi.json`](abi.json) | The same as a koilib ABI, ready to use |
| [`vectors.json`](vectors.json) | Test numbers: every implementation must give exactly these results |

Reference code: [`tools/twap-price/`](../../tools/twap-price/) (a reader library in JavaScript and a small
reference contract in AssemblyScript). Live demo: https://bawcejawn.github.io/Koinos-Tools/twap-price/

## Why

Koinos apps and contracts that need a price read a pool's reserves right now (its *spot* price). Examples found
while writing this (2026-12-05):

- [KoinDX v2 pairs](https://github.com/koindx/v2-sdk/blob/b0df3514713e001f23f3f2a26d55daa5c137aea8/src/abis/core-abi.ts)
  expose `get_reserves` (reserves, last block time, `kLast`) and no running price totals.
- [kUSD](https://github.com/imjwalker/kusd.koin/blob/5d5ef0fe0af8d6eafc0ee03a1e6339447b33f1e0/packages/contract/src/assembly/KusdGold.ts)
  values its KOIN vaults with the KoinDX KOIN/USDT spot ratio, together with a price an operator pushes in
  through the [KAP USD oracle](https://github.com/lukemwillis/kap-contracts/blob/1ee8ae3a5c1f331bb38c1f0f9779e1c4e2712831/contracts/usd-oracle/assembly/Usdoracle.ts).
- A Few Pools v2 pools keep running totals with `get_oracle`; its fields 1 to 5 are exactly this standard's fields 1 to 5.

Spot prices can be pushed inside one transaction or one block, and a nearly empty pool shows any price at all
(on 2026-12-03 a KoinDX pool lost about 99% of its money and a $4 trade moved KOIN's price there by 17%). An
operator-pushed price depends on one party. A time-weighted average read straight from pools needs neither.

Nothing like this was found as a Koinos standard: the official list has KCS-1 to KCS-5 (tokens, NFTs, metadata,
allowances), and no searches for "koinos oracle", "koinos twap" or "koindx" on GitHub turned up a cumulative-price
interface. The idea itself is well known: it is the cumulative price design popularised by Uniswap v2 on
Ethereum, written here from scratch for Koinos (Koinos block times, 64-bit reserves, protobuf).

## Specification

The words MUST, SHOULD and MAY are used as in RFC 2119.

### The read method

A contract that follows this standard (a *feed*: usually a pool, or a contract holding many pools) MUST offer:

| Method | Entry point | Arguments | Result | Read only |
|---|---|---|---|---|
| `get_price_observation` | `0xe7f0c49f` | `pair_arguments` | `price_observation` | yes |

The entry point is the first 4 bytes of `sha256("get_price_observation")`, as koinos-precompiler-as computes it.

```proto
message pair_arguments {
  bytes token_a = 1 [(koinos.btype) = ADDRESS];
  bytes token_b = 2 [(koinos.btype) = ADDRESS];
}

message price_observation {
  uint64 price_a_hi = 1 [jstype = JS_STRING];
  uint64 price_a_lo = 2 [jstype = JS_STRING];
  uint64 price_b_hi = 3 [jstype = JS_STRING];
  uint64 price_b_lo = 4 [jstype = JS_STRING];
  uint64 time_s = 5 [jstype = JS_STRING];
  bytes token_a = 6 [(koinos.btype) = ADDRESS];
  bytes token_b = 7 [(koinos.btype) = ADDRESS];
  uint64 reserve_a = 8 [jstype = JS_STRING];
  uint64 reserve_b = 9 [jstype = JS_STRING];
}
```

- The caller MAY give the two tokens in either order. The feed MUST fail if it has no pool for that pair, or if
  the two tokens are the same.
- A feed MUST answer for exactly one pool per pair. A DEX with several pools for the same pair (for example fee
  tiers) offers each extra pool as its own feed contract. Field 3 of `pair_arguments` is reserved for a later
  version that may add a pool id.
- `token_a`, `token_b` in the result MUST say the order the totals use (the feed's own order, which may differ
  from the caller's). It MUST be the same every time for the same pair.
- `price_a` (= `price_a_hi * 2^64 + price_a_lo`) is the running total of the price of `token_a` in `token_b`;
  `price_b` the same for `token_b` in `token_a`.
- A *price* is a Q64.64 number in base units: `floor(reserve_b * 2^64 / reserve_a)` for `price_a`, and
  `floor(reserve_a * 2^64 / reserve_b)` for `price_b`. Token decimals are not applied.
- `time_s` is the block time, in whole seconds (`head_block_time / 1000`, rounded down), the totals are up to.
  `0` means the feed has not started.
- `reserve_a`, `reserve_b` are the pool's reserves now, in base units.

### How a feed keeps the totals

- **F1. Update before the reserves change.** Before every swap, deposit, withdrawal or anything else that changes
  the reserves, the feed MUST carry the totals forward to the current block time using the reserves that held
  until now, then apply the change.
- **F2. One step.** Carrying forward from `time_s` to `now` (seconds) is:
  - if `time_s == 0`: set `time_s = now` and nothing else (the first update only starts the clock);
  - else if `now <= time_s`: change nothing (a second update in the same second adds nothing);
  - else if a reserve is 0: set `time_s = now`, and leave the totals as they are (no price, no addition);
  - else: `price_a += price_a_now * (now - time_s)`, `price_b += price_b_now * (now - time_s)`, both modulo 2^128,
    and `time_s = now`.
- **F3. Reading carries forward too.** `get_price_observation` MUST return the totals carried forward to the
  current block's time with F2 (when `time_s != 0`), without writing anything.
- **F4. Wrap, never reset.** The totals wrap around at 2^128 on purpose. Apart from that, they MUST never be set
  to any value other than what F2 gives: not by the contract's owner, not by an upgrade.
- **F5. Exact integer math.** A feed MUST produce exactly the results in [`vectors.json`](vectors.json)
  (`accumulate` cases: one F2 step from `observation` to `now_s`, using the reserves in the observation).

A reserve is below 2^64, so `reserve * 2^64` fits in 128 bits and a single price never overflows.

### How to read an average

Take two readings of the same feed and pair, `start` and `end`, with `end.time_s > start.time_s`:

```
seconds   = end.time_s - start.time_s
average_a = ((end.price_a - start.price_a) mod 2^128) / seconds      (Q64.64, token_a in token_b)
average_b = ((end.price_b - start.price_b) mod 2^128) / seconds      (Q64.64, token_b in token_a)
whole-token price of 1 token_a = average_a / 2^64 * 10^(decimals_a - decimals_b)
```

The subtraction modulo 2^128 gives the right answer even if a total wrapped between the readings, as long as the
true growth over the window is below 2^128, that is: average price (Q64.64 value / 2^64) times seconds is below
2^64. For real pools this holds by a wide margin (a price of 10^8 base units held for 10 years is about 3 * 10^16).
A reader MUST treat the average as unknown when (average price / 2^64) times seconds could reach 2^64: that only
happens with absurd prices, such as a reserve of 1 base unit against an enormous other side.

A reader:

- **R1.** MUST check both readings have `time_s != 0`, the same `token_a` and `token_b`, and `end.time_s > start.time_s`.
- **R2.** MUST use a window long enough for what it does, and MUST NOT use less than 1 minute: a Koinos block is
  about 3 seconds, so a short window can be held by a few blocks. A contract that moves money on the price SHOULD
  use 30 minutes or more. (The reference library refuses windows under 1 minute unless a test asks otherwise.)
- **R5.** MUST only trust feeds it has reason to trust. Any contract can answer this method, including a fake whose
  owner sets any price (the reference contract in this repo is exactly that, for testing). Check that the feed is a
  real pool whose reserves change only through trades, deposits and withdrawals, for example by its code hash.
- **R3.** SHOULD check the pool held enough money at both readings (`reserve_a`, `reserve_b`), and treat a thin
  pool's average as unknown. The average only shows what trades in that pool paid; a pool with little money in
  it is cheap to move for a long time.
- **R4.** SHOULD know that an average is a few minutes behind real moves. That is the price of being hard to fake.

On chain, a contract can't read past state, so a consumer keeps its own checkpoints: store a reading (for example
when an account opens a position, or on a keeper call at most every N minutes), then later read again and compute
the average between the stored and the new reading. Keep several checkpoints if a sliding window is needed.

### Off-chain readers: many pools

Apps and bots that read several pools for the same token SHOULD combine them the way
[`aggregate()`](../../tools/twap-price/src/aggregate.js) does: ignore pools holding less than a floor amount,
weigh each pool by the money in it and take the weighted median, drop pools more than 15% from that median and
take the median again, and flag the answer as *thin* when fewer than two pools or little money remain.

## Security considerations

- **Fake feeds.** The method says nothing about who runs the contract. See R5.
- **Same-block tricks.** Because of F2's same-second rule, pushing the price and undoing it inside one block adds
  nothing to the totals. Only a push that survives across blocks counts, for as long as it lasts.
- **Short windows.** Moving an average costs about (price move) x (pool depth) x (share of the window held).
  Long windows on deep pools are what make it expensive.
- **Block producers.** A producer that makes several blocks in a row can hold a price for those blocks without
  others trading against it. Windows far longer than a producer's run of blocks make this cheap trick useless.
- **Empty periods.** While a reserve is 0 the totals stop but the clock runs (F2), so an average over such a window
  reads too low. R3 (check reserves at both ends) catches the common case.
- **Donations and odd tokens.** A feed SHOULD use the reserves it accounts for, not its raw token balances, so
  sending tokens to the pool doesn't change the price. Tokens that charge fees on transfer or change balances by
  themselves can make reserves wrong; readers should not trust feeds of such tokens.
- **Upgrades.** A feed contract that can be upgraded could change how it keeps the totals. Readers that move money
  should check the feed's code hash and its upgrade rules (see the upgrade transparency item in this repo's roadmap).
- **Not a promise.** A time-weighted average is harder to fake, not impossible. It is one input; for big decisions
  combine many pools (above) and a sanity bound.

## Compatibility

- A Few Pools v2 pools: `get_oracle(token_a, token_b)` returns fields 1 to 5 with the same meaning and math. It does
  not return fields 6 to 9, so a reader must learn the token order from the pool itself (its `get_pool` method),
  and tell the reference library so with `twapQ64(start, end, { requireTokens: false })`. The library's
  `readAfpObservation` does this for you (`measureTwap(..., { kind: 'a-few-pools' })`), and the website lists A Few
  Pools' mainnet pools so nothing has to be typed.
- KoinDX v2 pairs: no running totals today. An off-chain reader can sample `get_reserves` over time instead, at the
  cost of trusting its own sampling; a pool upgrade adding F1 to F3 would make them feeds.
- Adding fields: later versions may add fields numbered 10 and up. Readers MUST ignore fields they don't know.

## References

- Uniswap v2 whitepaper, section 2.2 "Price oracle": https://uniswap.org/whitepaper.pdf
- Koinos Contract Standards: https://github.com/koinos/koinos-contract-standards
- A Few Pools pool v2 oracle design (reviewed read-only at commit `d85bee9c`), the seed for this standard.
