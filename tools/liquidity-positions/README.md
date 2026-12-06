# Liquidity positions

The A Few Pools and KoinDX pool shares any Koinos address holds: how big each share is, what is in it now, and
what the coins put in would be worth if they had just been held. Read only. An add-on to the
[portfolio](../portfolio/), which counts tokens but not pool shares.

Page: <https://bawcejawn.github.io/Koinos-Tools/liquidity-positions/>

## Use it from code

```js
import { readPositions } from './src/positions.js'; // Node.js 22+ or a browser, no dependencies

const v = await readPositions({ url: 'https://api.koinos.io', owner: '1...' });
for (const p of v.positions) console.log(p.words.title, p.words.lines, p.compare);
```

`readFlows` (what the history put in and took out), `readAfpPosition`, `readKoindxPosition` and
`comparePosition` are exported too. Pass `venues: { afp: { contract, pairs }, koindx: { pairs } }` for test copies.

## How it reads

| Venue | Share | Pool | History events |
|---|---|---|---|
| A Few Pools (one pool contract) | `get_shares` | `get_pool` | `pool.liquidity_event` |
| KoinDX (one contract per pair) | `balance_of` of the pair's pool token | `get_tokens`, `get_reserves`, `total_supply` | `core.mint_event`, `core.burn_event`, pool token moves |

"If you had just held" is shown only when the history explains every share held now. Otherwise the reason is
given in plain words.

## Tests

- `npm test`: real mainnet events and answers (`test/fixtures.js`), a real A Few Pools position compared with
  holding, every reason it can't compare, history paging, and a pretend node (`test/fake-node.js`).
- `npm run test:liquidity-positions`: the page in a real browser against the pretend node, on mainnet and on a
  local test chain with pasted contract copies. Mainnet is never called.

Research: [docs/research/a-few-pools-pieces.md](../../docs/research/a-few-pools-pieces.md#item-47-liquidity-positions).
