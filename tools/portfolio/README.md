# Portfolio

Every token one or more Koinos wallets hold, added up, with what it is worth in KOIN (and in
US dollars when there is a sure price), read from the chain itself. Read only: nothing here signs or sends anything, and no key is
used. Prices are a guide, not advice.

- **Page:** https://koinos-tools.pages.dev/portfolio/ ([`site/portfolio/`](../../site/portfolio/))

## How values are worked out

| Step | How | Notes shown |
|---|---|---|
| Which tokens | KOIN, VHP, vUSDT, vUSDC, vETH (mainnet), every token in the newest 1,000 history entries of each wallet (the [wallet scanner](../wallet-scanner/)'s `readActivity`), and any typed in | Says when history was cut short or the node keeps none |
| Amounts | `balance_of` on each token, for each wallet, added up (up to 10 wallets, 60 tokens) | A token that cannot be read is named and left out of the total |
| Value in KOIN | The token's KoinDX pool with KOIN, at its price now (the [swap and quote](../swap-quote/) reader) | Amber when selling all of it in that pool pays 5% or more less; amber when the pool holds under 10,000 KOIN |
| Value in dollars | KOIN's price from the KOIN/vUSDT and KOIN/vUSDC pools, weighted by the money in each (the [fair price](../twap-price/) tool's weighted median); vUSDT and vUSDC count as $1. **Off now** while the bridge that made them is paused: [the dollar switch](../koin-usd-price/src/dollars.js) | `noDollars` says why there is no dollar value; else, says when the dollar pools hold little money |
| Copies | Matched by address with the [verified token list](../token-list/) | Red, never counted |
| Not verified | Counted | Grey: its price comes from a pool anyone can make |

The total shows both the pool-price value and what selling everything now, one token at a time,
would pay. On a test chain there are no prices: balances only.

## Spam token filter (item 141)

[`src/spam.js`](src/spam.js) hides junk tokens airdropped to a wallet: not verified, and on the checked scam reports,
a copy of a real token's name, a web address in the name, or bait words like "claim" or "free". The page hides those
rows behind **Show hidden**; **Not junk** keeps a token (in this browser only, `koinos-tools.not-spam`). The wallet
history page uses the same rules for entries where junk is all that arrived. `npm run test:spam-filter` tests both pages.

## Use it in your own code

```js
import { readPortfolio, MAINNET_CHAIN_ID } from './portfolio.js';
import { loadSiteFiles } from '../../wallet-scanner/src/scanner.js';

const { files, notes } = await loadSiteFiles();
const p = await readPortfolio({ url: 'https://api.koinos.io', chainId: MAINNET_CHAIN_ID, owners: ['1...', '1...'], files, notes });
p.totals;  // { koin, sellKoin (BigInt, 8 decimals), usd, uncounted }
p.rows;    // [{ symbol, total, balances, koinValue, sellKoin, impactPct, usd, counted, notes }]
p.koinUsd; // { price, thin, sources } or null
```

No dependencies; runs in Node 22+ and in the browser. Every node call goes through the read-only
helpers of the wallet scanner and the swap and quote tool (`READ_METHODS`).

## Tests

- `test/` (part of `npm test`): the real KoinDX pools read from mainnet on 2026-12-05 (the swap and quote
  tool's fixture): KOIN in dollars, sell value and price impact, thin pools, copies, tokens with no
  pool, unreadable tokens, several wallets, input checks, and the page's safety rules.
- `e2e/portfolio.e2e.js` (`npm run test:portfolio`, needs Docker): two wallets on a local chain added up,
  then the page in a real browser on the local chain and with its mainnet calls answered from the real
  mainnet pool data (never mainnet itself).
