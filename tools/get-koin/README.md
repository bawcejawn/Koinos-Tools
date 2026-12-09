# Get KOIN safely

Where to get KOIN, how to move it into a Koinos wallet, and the traps to avoid, in numbered steps.
Page: https://bawcejawn.github.io/Koinos-Tools/get-koin/

## How it works

- `src/get-koin.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- `ROUTES` and `TRAPS`: the five ways in (no wallet yet, an exchange, coins on Ethereum, other Koinos tokens, a friend)
  and five traps, as fixed text with links to this site's tools, A Few Pools and Official links. `CHECKED` is the date
  the facts were checked; exchange listings are never promised (the page says to check the exchange's own page).
- `checkAddress(text, sameNames)`: no network. It tells apart the real KOIN (19GYjD...), the old launch KOIN
  (15DJN4...), tokens that borrow the KOIN name (from `site/token-list/same-names.json`), vKOIN on Ethereum, any other
  Ethereum address, a typo (Koinos checksum, via the kit's `addressBytes`) and a good Koinos address.
- It never reads a node, asks for a key, signs or sends anything.

## Tests

- `npm test`: the rules (`test/get-koin.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:get-koin` (Playwright's Chromium): the page in a real browser, with a pretend node.
