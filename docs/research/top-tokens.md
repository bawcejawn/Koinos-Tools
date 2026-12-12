# Top tokens this week

## Item 93: Top tokens this week

**Real-world use.** Someone hears "token X went up 300%" and wants to see the whole market at once: what is big, what is
tiny, what moved this week. Carl (2026-12-11) asked for "a big ticker board with all the tokens sortable", so this item
became that board, with the week's movers on top.

**What exists (checked 2026-12-11).** KoinFlow (koinflow.netlify.app) has a chart per pair: we link to it and draw no
charts of our own (Carl's rule). KoinDX and A Few Pools each list their own pools, and koinosscan.com lists token
contracts. Nothing put every KOIN pool of both venues on one sortable board with a week change. We build on our own
pool depth board's reads and the KOIN price page's dollar price; nothing is copied.

**How it is built.**
- Now: the page reads every KOIN pool live from a public node (api.koinos.io, then api.koinosblocks.com if the first
  fails), using `tools/pool-depth/src/depth.js` (which tokens: the token list tried against KOIN on A Few Pools, plus
  KoinDX's KOIN pairs). A token's price is all its KOIN pools together: KOIN in them / token in them, with the token's
  decimals from the token list. Dollars come from `tools/koin-usd-price` (stablecoin pools).
- This week: `site/top-tokens/snapshots.json` keeps up to 15 days of past prices. `npm run top-tokens` adds one (read
  only). Since 2026-12-10 GitHub Actions may only test and publish our own code (CLAUDE.md rule 6), so this runs by hand
  or as a job on Carl's own computer (the site-jobs runner), never in a workflow. Without a snapshot from 5.5 to 8.5
  days ago, the column shows –.
- Thin pools (under 1,000 KOIN) are marked and left out of the biggest movers: one trade moves them a lot.
- Read only: nothing is signed or sent. Symbols from the chain keep letters and digits only and are shown as text.
