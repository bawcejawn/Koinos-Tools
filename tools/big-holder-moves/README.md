# Big holder moves

Shows when the biggest holders of a token move or sell, with an alert recipe. (Next-100 idea 25.)
Page: https://koinos-tools.pages.dev/big-holder-moves/

## How it works

- `src/big-holder-moves.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- It reads the token's `total_supply`, `symbol` and `decimals` (fixed decoding) and its own history
  (`account_history.get_account_history`), newest first, 2,000 entries a step, and decodes transfer, mint and burn
  events with fixed code. Reverted transactions are skipped. Moves of at least a chosen share of the supply are "big".
- A move into A Few Pools' pool contract (`17JXKT...`) or a KoinDX pair holding the token is "most likely a sell";
  out of one, "most likely a buy" (pairs from `site/known-contracts/koindx-pairs.json`). Names come from the site's
  checked lists. Block times are read for the big moves only (two reads each, at most 25).
- "Check every known token" asks the same of every verified token on our list: its newest 200 history entries, two
  tokens at a time, most sold first. A token that could not be read is named, never counted as quiet.
- `npm run big-holder-moves -- <token> [--min 1]` prints the same from the command line. It never signs or sends.

## Tests

- `npm test`: the rules (`test/big-holder-moves.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:big-holder-moves` (Playwright's Chromium): the page in a real browser, with a pretend node.
