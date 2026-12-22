# Pool depth board

How much KOIN is in every KOIN pool on A Few Pools and KoinDX, how that changed in the last day, and a warning
when a pool suddenly loses a big part of it. Read only.

Page: <https://koinos-tools.pages.dev/pool-depth/>

## Run it

```sh
npm run pool-depth                                   # print every pool now (mainnet, read only)
npm run pool-depth -- --out site/pool-depth/data     # also write latest.json and history.json
```

A job on the owner's computer (before each site update, [docs/ops/data-refresh.md](../../docs/ops/data-refresh.md)) runs it with
`--previous <published history.json>`, so the history grows without a server. Files: `koinos-pool-depth/1`
(latest.json) and `koinos-pool-depth-history/1` (history.json: `{ t, k: { "<venue>:<address>": wholeKoin } }`).

## Use it from code

```js
import { candidates, readDepth, findDrops } from './src/depth.js'; // Node.js 22+ or a browser, no dependencies

const c = candidates(tokenList); // site/token-list/mainnet.json
const { pools, problems } = await readDepth({ url: 'https://api.koinos.io', afpTokens: c.afpTokens, koindxPairs: c.koindxPairs });
```

## Tests

- `npm test`: real mainnet answers from every pool (`test/fixtures.js`), pairs without KOIN, unreadable pools,
  the drop rule at its edges, history limits, and checks of every file read from the network.
- `npm run test:pool-depth`: the page in a real browser with the published files and a pretend node: warnings,
  A Few Pools first, Check now, and a local test chain with pasted copies. Mainnet is never called.

Research: [docs/research/a-few-pools-pieces.md](../../docs/research/a-few-pools-pieces.md#item-51-pool-depth-board).
