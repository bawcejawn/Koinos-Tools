# KoinCity stakes viewer

Paste any Koinos address and see what it still has in the old KoinCity contracts (the KoinCity site is gone; the contracts stay on chain): tokens staked in pools,
rewards waiting, rewards claimed, and token locks it receives. Reward tokens are checked against the
[verified token list](../token-list/), and copies of real tokens are flagged. Read only.

Page: <https://bawcejawn.github.io/Koinos-Tools/koincity-stakes/>. To claim, unstake or swap what you
claimed, the page links to A Few Pools first, then KoinCity.

## Use it from code

```js
import { readKoinCity } from './src/stakes.js'; // Node.js 22+ or a browser, no dependencies

const tokenList = await (await fetch('https://bawcejawn.github.io/Koinos-Tools/token-list/mainnet.json')).json();
const v = await readKoinCity({ url: 'https://api.koinos.io', owner: '1...', tokenList });
for (const s of v.stakes) console.log(s.words.title, s.words.lines, s.words.flag.text);
for (const l of v.locks) console.log(l.words.title, l.words.state); // locked, claimable or claimed
```

`readStakes`, `readLocks`, `decodeStakeList`, `decodeLockList`, `describeStake`, `describeLock` and
`tokenFlag` are exported too. Pass `contracts: { staking, locks }` to read test copies on another chain.

## How it reads

| Contract (mainnet) | Calls |
|---|---|
| Staking `1JpcbhG3PtPyDS8yumjoBC4EPHnN9tQVwQ` | `getTotalStakes`, then `getStakes` newest first, 8 pools per call |
| Token lock `1FT1D2jLKeeEFcfG5Zo7WKfYNHH9MMeK5N` | `getMyTokenLocksCount`, then `getMyTokenLocks` by position |

The field numbers were read from the contracts' ABIs on mainnet (2026-12-06) and written into
`src/stakes.js` by hand. No ABI from the chain is turned into code. Many KoinCity pools name KOIN by its old
address `15DJN4a8SgrbGhhGksSBASiSYjGnMU8dGL`; the page says so instead of calling it a copy.

## Tests

- `npm test`: real mainnet answers decoded (`test/fixtures.js`), paging, lock filtering, token flags, page rules.
- `npm run test:koincity-stakes`: the page in a real browser against a pretend node (`test/fake-node.js`) in the
  same layout, on mainnet and on the local test chain with pasted contract addresses. Mainnet is never called.

Research: [docs/research/a-few-pools-pieces.md](../../docs/research/a-few-pools-pieces.md#item-46-koincity-stakes-viewer).
