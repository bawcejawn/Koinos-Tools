# KOIN price in US dollars

One fair KOIN price in dollars from the KOIN/vUSDT and KOIN/vUSDC pools on A Few Pools and KoinDX: a median
weighted by the money in each pool, skipping thin or drained pools and pools far from the others. It says
which pools fed the price and why any were left out. Read only.

Page: <https://bawcejawn.github.io/Koinos-Tools/koin-usd-price/>

## Use it from code

```js
import { readKoinUsd, describeSources } from './src/price.js'; // Node.js 22+ or a browser, no dependencies

const r = await readKoinUsd({ url: 'https://api.koinos.io' });
console.log(r.price, r.thin, describeSources(r));
```

`readReserves` (one pool), `fairPrice` (reserves to price) and `testPools` (test copies on a test chain) are
exported too. The rules are the fair price tool's `aggregate()` ([tools/twap-price](../twap-price/)).

## Tests

- `npm test`: real mainnet answers from all four pools (`test/fixtures.js`), unreadable pools, drained and
  far-off pools, thin prices, and test-chain pool lists.
- `npm run test:koin-usd-price`: the page in a real browser against a pretend node with the real answers, on
  mainnet and on a local test chain with pasted copies. Mainnet is never called.

Research: [docs/research/a-few-pools-pieces.md](../../docs/research/a-few-pools-pieces.md#item-49-koin-price-in-us-dollars).
