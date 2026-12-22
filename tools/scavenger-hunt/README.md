# Chain scavenger hunt

Ten clues lead to real things on Koinos, like an @name, a contract or a block. Solve all ten for the week's badge.
Page: https://koinos-tools.pages.dev/scavenger-hunt/

## How it works

- `src/scavenger-hunt.js`: `makeHunt` picks the week's ten clues (four blocks, three tokens, one contract, two Koinos
  words) with a seed made from the UTC week number, so everyone gets the same clues. Tokens and contracts come from this
  site's checked lists (`site/token-list/mainnet.json`, `site/known-contracts/mainnet.json`); a token is only used when
  no other listed token shares its symbol. Block clues name heights up to 41,649,700 on mainnet.
- `blockFacts` reads one block (`block_store.get_blocks_by_height`) through the starter kit's read-only client
  (`tools/kit/src/chain-read.js`): its id, transaction count, UTC day and producer. `isRight` compares answers without
  case or spaces.
- `hintFor`: a hint after two misses (how long the answer is), then its first character. Each block clue has a button
  that shows the block right on the page, so no explorer is needed.
- `readProgress` / `solve` / `shareLine`: found clues and badges, kept only in the person's browser
  (`koinos-tools.scavenger-hunt.v1`). The share line shows squares, never answers.
- It never signs, sends or stores anything on chain, and never asks for a wallet.

## Tests

- `npm test`: the rules (`test/scavenger-hunt.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:scavenger-hunt` (Playwright's Chromium): the page in a real browser, with a pretend node.
