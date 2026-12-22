# Every token, graded

Every token on Koinos mainnet, each with a grade from A to F from the token report card, in one list to sort
and filter. Roadmap item 64.
Page: https://koinos-tools.pages.dev/token-grades/

## How it works

- The token list comes from chain memory (`tools/chain-memory`): every contract that answers like a token,
  KoinDX pool shares left out (309 at block 41,649,700).
- `src/cli.js` (`npm run token-grades`) grades the next tokens with `reportCard()` from
  `tools/token-report-card` and writes `site/token-grades/grades.json` (`koinos-token-grades/1`). A job on the owner's
  computer runs it before each site update with `--grade 20 --budget 300`, starting from the list the site published last time:
  never-graded tokens first, then the oldest grades. Each grade keeps its date, and the reads are calm.
  It reads lightly (1,000 history entries, 10 seconds per token) and tries the next public node when one fails.
  A token that cannot be read keeps its earlier grade and is marked with the time it failed.
  It can never hang (Carl's PC runner, 2026-12-16): every node request gives up after 20 seconds (even when a
  node never answers), one token's card stops after 90 seconds or when `--budget` runs out, the list is still
  written, and the step exits. Each skip prints a line naming the node and the token.
- `src/token-grades.js` (browser-safe, no network): the list format and its check (`validateGrades`), the batch
  picker, merging, and what the page does with the list (counts per grade, filters, search, sort).
- The page reads only `grades.json` from this site. It never reads the chain, signs or sends anything. A swap
  button shows only for a graded token with a pool that is not an F, and opens A Few Pools in a new tab.
- The repo keeps a copy that lists every token with no grades yet (`npm run token-grades`, no options); a test
  checks it matches chain memory.

```sh
npm run token-grades                     # repo copy: every token, no grades (no network)
npm run token-grades -- --grade 5        # grade the next 5 tokens from public mainnet nodes (read only)
```

## Tests

- `npm test`: the rules (`test/token-grades.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:token-grades` (Playwright's Chromium): the page in a real browser with a known list: the grade
  wall, filters, search, sort, links, "Show more", text from the list kept as text, a damaged list.
