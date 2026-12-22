# This week on Koinos

The last 7 days of Koinos in one page: transactions and active wallets, the busiest contracts, Koinos Fund
proposals and their next payout, the busiest KoinDX pairs, and counts of new contracts (from New on Koinos).
Moved here from A Few Pools' "This week" page (2026-12-08).
Page: https://koinos-tools.pages.dev/this-week/

## How it works

- `src/cli.js` (`npm run this-week -- --out site/this-week/data --previous <published week.json>`): run on the
  owner's computer before each site update. It reads the irreversible mainnet blocks since the last run (up to a time budget,
  smaller batches when a node struggles), the Koinos Fund contract (proposals, votes, next payout), names for the
  busiest contracts, and once a day KoinDX's public pair list (`api.koindx.com/v2/pairs`). Chain reads go through
  the starter kit's read-only client. It writes `site/this-week/data/week.json` (git-ignored, made at publish time).
- `src/this-week.js`: the build step (`updateWeek`) and the pure helpers the page uses (`summarizeWeek`,
  `weeklyPairs`, `fundPlan`). Names from our checked lists (known contracts, verified token list, contract audit)
  are shown as they are; names a contract picked for itself (name service, token symbol) are shown in quotes.
- The page reads only `data/week.json` and `../new-on-koinos/new.json` from this site (CSP `connect-src 'self'`).
  It never reads the chain, signs or sends anything.

## Tests

- `npm test`: the rules (`test/this-week.test.js`, with a pretend node) and the page's safety checks (`test/site.test.js`).
- `npm run test:this-week` (Playwright's Chromium): the page in a real browser with a known week file, nothing read from a node.
