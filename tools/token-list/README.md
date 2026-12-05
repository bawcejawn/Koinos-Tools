# Verified token list and look-alikes

The real addresses of Koinos tokens and known copies, as one open JSON file, plus code that reads
and checks it.

- **Page for people:** https://bawcejawn.github.io/Koinos-Tools/token-list/ (check any token, with try-it examples)
- **The list:** [`site/token-list/mainnet.json`](../../site/token-list/mainnet.json), served at
  https://bawcejawn.github.io/Koinos-Tools/token-list/mainnet.json
- **The standard (file format and rules for apps):** [`standards/token-list/`](../../standards/token-list/)
- **Code:** [`src/token-list.js`](src/token-list.js), one ES module with no dependencies, for Node and browsers.

## Use it from your own code

```js
import { checkToken, search, readTokenInfo } from './token-list.js';
const list = await (await fetch('https://bawcejawn.github.io/Koinos-Tools/token-list/mainnet.json')).json();

// A token your app is about to show or trade: match by address, warn on copied names.
const info = await readTokenInfo('https://api.koinos.io', address); // { symbol, name, decimals }, read only
const { status, real } = checkToken(list, { address, symbol: info.symbol });
// 'verified' | 'known-lookalike' | 'lookalike' (copies a verified name; real = the real token) | 'unknown'
```

`search(list, text)` answers what a person typed (symbol, name or address), and `validateList(list)`
checks a list against the standard. `look(symbol)` gives the "reads the same" form of a symbol.

## Tiers: every token found, not only one exchange's

Each token has a tier that says how much is known: **verified** (a public source names the
address), **known code** (found on chain, runs exactly a checked token code such as the KoinCity
template) or **unreviewed** (found on chain, only its symbol, name and decimals read). See the
[standard](../../standards/token-list/README.md#tiers) for what each tier does and does not mean.

- `npm run token-list:discover -- --out found.json` reads every token in every KoinDX pool and
  every KoinCity stake pool from mainnet, slowly (public nodes answer HTTP 429 when read too fast).
  READ ONLY.
- `node tools/token-list/src/merge-found.js found.json` adds what it found to the list in the right
  tier; copies of verified names become look-alikes. Review the diff before committing.
- `node tools/token-list/src/scan-probe.js` measures what a scan of every block would cost (a few
  sample reads). Measured 2026-12-05: 41.6 million blocks, about 42 GB and 76 hours of reads one
  at a time.

## Keeping the list right

- `npm run token-list:recheck` reads every listed token's symbol, decimals and code fingerprint
  from Koinos mainnet and compares them with the list. It is **read only**: no key, nothing signed or sent.
- The **Token list mainnet check** GitHub workflow runs it on every pull request that changes the
  list, every Monday, and on demand.
- `npm test` checks the list's format, its sources, that no two verified symbols read the same,
  and the page. `npm run test:token-list` (needs Docker) tests the chain reader on the local test
  chain and the page in a real browser, with the page's mainnet calls answered by the local chain.

## Where the entries came from

- [KoinDX token list](https://github.com/koindx/token-list) (MIT) at commit `70b58cd`: the 32
  KoinDX-listed tokens (KOIN and VHP there are named `koin` and `vhp`; their addresses come from
  koilib 10.0.0's docs and the allowance checker).
- A Few Pools' official token list (`js/official-tokens.js` at commit `d85bee9`): the Ethereum
  twins, RLE, and the five known look-alikes. Carl, its author, released these parts under MIT
  for this repo, along with the look-alike reading rules from `js/token-safety.js`.
- App links: the token's own bridge or app where one exists, and the public exchanges that list it.
