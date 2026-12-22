# Yearly tax report

Every buy, sell, swap, reward and payment of a Koinos wallet for one year, with the KOIN value of each swap, as a spreadsheet to give an accountant or import into a tax app like Koinly (read only). Koinos only: other chains are left to tax apps that already cover them.
Page: https://koinos-tools.pages.dev/tax-report/

## How it works

- `src/tax-report.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- It reads one wallet's account history (`account_history.get_account_history`, pages of 100) and each transaction's receipt and block time from the public nodes, keeps only the chosen year (UTC), and turns each entry into tax rows: swaps and burns are trades (the KOIN side gives the value), block rewards are `mining` income (VHP spent is a `cost`), sends are withdrawals, coins minted to you are airdrops. Moves of the same token inside one trade are added up first (split routes, change handed back), and a trade that ends in the token it started with counts only its gain or loss. Junk tokens sent to the wallet are left out unless you untick the box. Failed transactions and approvals are left out.
- The Koinly file follows Koinly's own guide for custom files (checked 2026-12-21): a `Tag` column, UTC dates, tokens as `SYMBOL:ADDRESS` (KOIN by name), no net worth (Koinly takes only ordinary money there), and `liquidity in` / `liquidity out` only against a pool-share token.
- It never signs or sends anything, and it adds no dollar prices itself: Koinly prices the coins it knows when you import. It stops at 5,000 entries and says so.
- The page is the tool. Files are made in the browser and saved by you; nothing is uploaded.

## Tests

- `npm test`: the rules (`test/tax-report.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:tax-report` (Playwright's Chromium): the page in a real browser, with a pretend node.
