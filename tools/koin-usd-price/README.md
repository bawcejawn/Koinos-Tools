# KOIN price in US dollars

One fair KOIN price from the KOIN/vUSDT and KOIN/vUSDC pools on A Few Pools and KoinDX: a median
weighted by the money in each pool, skipping thin or drained pools and pools far from the others. It says
which pools fed the price and why any were left out. Read only.

Page: <https://koinos-tools.pages.dev/koin-usd-price/>

## Use it from code

```js
import { readKoinUsd, describeSources } from './src/price.js'; // Node.js 22+ or a browser, no dependencies

const r = await readKoinUsd({ url: 'https://api.koinos.io' });
console.log(r.dollars ?? `${r.price} vUSDT or vUSDC`, r.thin, describeSources(r));
```

`r.price` is what one KOIN trades for in vUSDT or vUSDC. `r.dollars` is the same number while those coins can be counted
as $1, and `null` while they can't. **It is `null` now** (checked 2026-12-31): the Vortex bridge that made them was hacked
on 2026-12-10 and its Koinos contract was paused on 2026-12-12 (block 41,859,054), so nobody can turn them back into USDT
or USDC. The switch and the words every page uses are in [`src/dollars.js`](src/dollars.js); it is turned back on by hand,
only when the bridge is open again **and** koinos.io says it is safe. The KOIN price, Portfolio, Top tokens, Split the
bill and This week on Koinos pages all follow it.

`readReserves` (one pool), `fairPrice` (reserves to price) and `testPools` (test copies on a test chain) are
exported too. The rules are the fair price tool's `aggregate()` ([tools/twap-price](../twap-price/)).

## Tests

- `npm test`: real mainnet answers from all four pools (`test/fixtures.js`), unreadable pools, drained and
  far-off pools, thin prices, and test-chain pool lists.
- `npm run test:koin-usd-price`: the page in a real browser against a pretend node with the real answers, on
  mainnet and on a local test chain with pasted copies. Mainnet is never called.

Research: [docs/research/a-few-pools-pieces.md](../../docs/research/a-few-pools-pieces.md#item-49-koin-price-in-us-dollars).
