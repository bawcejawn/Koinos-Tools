# Word of the block

A daily five-letter word, picked by the chain. Guess it in six tries; green is the right letter in the right place,
yellow is in the word but elsewhere. Wins on days in a row make a streak.
Page: https://koinos-tools.pages.dev/word-of-the-block/

## How it works

- `src/word-of-the-block.js`:
  - `findDayBlock(reader, day)` finds the first block of a UTC day by reading blocks by height (a guess from the head's
    time, then a widening and a binary search), and returns the block before it: the last block of the day before.
    It waits until the day's first block is irreversible, so the pick never changes.
  - `answerFor(blockId)`: the first 4 bytes of sha256("koinos-word v1" ++ block id bytes) pick one of `WORDS` (228 plain
    everyday words; changing the list or its order changes every word, so a new list needs a new `PICK` version).
  - `score`, `play`, `readGuess`, `record`, `readRecord`, `liveStreak`, `shareLine` (squares only, never letters),
    `keyMarks` (colours for the letter keys), `winCounts` (the bars at the end).
- Reads go through the starter kit's read-only client (`chain.get_head_info`, `block_store.get_blocks_by_height`). Nothing
  is signed or sent. The page keeps the streak and the last 14 games in this browser only (`koinos-tools.word-of-the-block.v1`).
- Anyone can work out the word once the block exists: it is fair, not secret.

## Tests

- `npm test`: the word list, the pick against Node's sha256, the colours with repeated letters, finding the day's block on a
  pretend chain (and refusing blocks that don't fit), the game, the streak, saved data and the share line
  (`test/word-of-the-block.test.js`); the page's safety checks (`test/site.test.js`).
- `npm run test:word-of-the-block` (Playwright's Chromium): the page with a fake clock and a pretend node in the real block
  layout: a miss, a win, the squares, the streak, a reload, the word still being locked, and no node.
