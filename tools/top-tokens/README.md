# Top tokens this week

A ticker board of every token with a KOIN pool on A Few Pools or KoinDX: price in KOIN (and in dollars when there is a sure price), KOIN in its pools,
this week's change and biggest movers, every column sortable.
Page: https://koinos-tools.pages.dev/top-tokens/

## How it works

- `src/top-tokens.js`: pure rules (no network): rows from the pools, snapshots, the week change, sorting, movers, wording.
- The page reads every KOIN pool live from api.koinos.io (api.koinosblocks.com if that fails) with the pool depth
  tool's reads, and the dollar price with the KOIN price tool's (left out while [its dollar switch](../koin-usd-price/src/dollars.js) is off). It never signs or sends anything.
- `src/cli.js` (`npm run top-tokens`): adds one snapshot of prices to `site/top-tokens/snapshots.json` (read only).
  Run it by hand or from a job on your own computer, once a day or more. Never from GitHub Actions (CLAUDE.md rule 6).

## Tests

- `npm test`: the rules and the snapshot command with real mainnet pool answers (`test/top-tokens.test.js`) and the
  page's safety checks (`test/site.test.js`).
- `npm run test:top-tokens` (Playwright's Chromium): the page in a real browser, with a pretend node.
