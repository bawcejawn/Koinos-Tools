# Fair game helpers

Two small helpers so a game on Koinos can't be rigged: secret moves (commit and reveal) and fair dice or picks from a
future block. Page: https://bawcejawn.github.io/Koinos-Tools/fair-game-helpers/

## How it works

- `src/fair-game-helpers.js`:
  - Secret moves: `newMoveCode()` (32 random bytes, hex), `lockMove(move, code)` = SHA-256 of
    `koinos-fair-move v1\n<code>\n<move>`, `checkMove(fingerprint, move, code)`, `revealText` / `readReveal`.
    The code is a game value, not a wallet key: it can't move coins.
  - Fair picks: `pickHeight(head)` (at least 20 blocks ahead), `readBlockId(reader, height)` (only once the block is
    irreversible), `rollDice(blockId, { sides, count, label })`, `shuffleFromBlock(blockId, items, { label })`.
    The seed is SHA-256 of `koinos-fair-pick v1\n<label>\n<block id>`; numbers come from the raffle's bias-free
    stream (`tools/raffle/src/draw.js`).
- One read: `block_store.get_blocks_by_height` through the kit's read-only client. Nothing is signed or sent.

## Tests

- `npm test`: the hashes (checked against Node's own SHA-256), changed moves, dice spread, the block read
  (`test/fair-game-helpers.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:fair-game-helpers` (Playwright's Chromium): the page in a real browser, with a pretend node.
