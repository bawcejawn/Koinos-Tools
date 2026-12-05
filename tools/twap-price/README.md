# Open price feed (TWAP): reference code

Reference code for the [Open Price Feed standard](../../standards/twap-price/README.md): a fair,
time-weighted average price (TWAP) from Koinos DEX pools.

- **Website (with a demo mode):** https://bawcejawn.github.io/Koinos-Tools/twap-price/
- **Standard, ABI, test numbers:** [`standards/twap-price/`](../../standards/twap-price/)

| Folder | What it is |
|---|---|
| [`src/twap.js`](src/twap.js) | Exact math with BigInt: one accumulator step (`accumulate`), the average between two readings (`twapQ64`), spot price (`spotQ64`), decimals (`q64ToDecimal`) |
| [`src/read.js`](src/read.js) | Reads a feed with koilib (`readObservation`; `readAfpObservation` for A Few Pools pools), reads twice and averages (`measureTwap`), and turns the answer the way you asked (`priceOf`) |
| [`src/sources.js`](src/sources.js) | Real mainnet pools that keep a time-weighted price today (the website's pool list) |
| [`src/aggregate.js`](src/aggregate.js) | One price from many pools: weighted median, floors, outliers, a "thin" flag |
| [`src/simulate.js`](src/simulate.js) | A pretend pool for the website demo and the tests |
| [`src/abi.js`](src/abi.js) | koilib ABIs: the standard, the reference contract, and the two A Few Pools pool reads (`AFP_POOL_ABI`) |
| [`contract/`](contract/) | Reference feed contract in AssemblyScript (MIT) |
| [`src/check-mainnet.js`](src/check-mainnet.js) | Read-only mainnet check of the six A Few Pools pools the page offers (`npm run twap-price:check-mainnet`; runs in GitHub Actions on changes and every Monday) |
| `test/` | Fast tests (`npm test`) |
| `e2e/` | The reference contract on a real local chain (`npm run test:twap-price`, needs Docker) |

## Safety

- Read only. Nothing in `src/` signs or sends a transaction, or asks for a key.
- The reference contract holds no tokens. Only its own key can set its pair and reserves, and the tests deploy it
  only on the [local test chain kit](../local-chain/), with keys made at random when the test runs.
- Numbers from a node are checked (whole numbers, 64-bit range, the pair asked about) before they are used, and the
  website shows them as text only.

## The reference contract

`contract/` is a tiny feed for tests and demos. It is **not a pool**: `set_reserves` stands in for a swap. The part
a real pool copies is `accumulate()` in [`PriceFeed.ts`](contract/assembly/PriceFeed.ts) and the two rules around
it (update with the old reserves before they change; carry forward on read). `preview_accumulate` runs one
accumulator step on any input, so the test numbers can be checked against the real WebAssembly.

The protobuf code is written by hand (no protoc download), and the build is pinned. It is reproducible: the
end-to-end test checks the built file's sha256 against [`contract/wasm.sha256`](contract/wasm.sha256).

```sh
npm run build:twap-contract   # installs the pinned compiler in contract/ and builds contract/build/price-feed.wasm
npm run test:twap-price       # builds, then deploys and checks it on a local chain (needs Docker)
```

## Where it came from

- The cumulative-price idea is public (Uniswap v2). The A Few Pools v2 pool oracle uses it on Koinos; this code was
  written fresh for Koinos Tools.
- `aggregate.js` (weighted median, floors, outliers, thin flag) is adapted from `js/koinprice.js` in
  [A Few Pools](https://github.com/bawcejawn/A-Few-Pools) at commit `d85bee9c9fb6d6d5ac883615d56756d09e369b58`.
  Its copyright holder (Carl, `bawcejawn`) released that part under MIT for this repo. Token addresses, A Few
  Pools' own contracts and its chain reading were left out.
