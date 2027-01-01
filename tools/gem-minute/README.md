# Gem Minute

Drop matching gems so they join into bigger ones for 60 seconds. Your friend gets the same gems in the same order. No wallet, no sign-up.
Page: https://koinos-tools.pages.dev/gem-minute/

## How it works

- `src/gem-minute.js`: the rules. Falling gems, joins, chains, stars, the magnet, spills. No drawing, no clock, no `Math.random()`.
  `replay(board, drops, rng)` plays a finished game again and gives its score.
- `site/gem-minute/play/`: the game, full screen, made with the shared parts in `site/assets/dare.js`
  ([how they work](../../docs/dare-games.md)); `gems.js` draws the gems. `site/gem-minute/` is its tool page.
- A dare link holds the board, the score and the score at every five seconds (`paceText`, `readPace`), so the friend's score runs
  along live. A link with only the first two works too.
- With no dare in the link, everyone gets the same gems of the day. **New gems** deals a random board.
- No wallet, no node, no counter. The best score stays in the browser.
- `scripts/share-picture.js` draws `site/gem-minute/share.png`, the picture a sent link shows.

Changing any number in the rules changes what old dare links are worth: `test/gem-minute.test.js` holds a known game to notice it.

## Tests

- `npm test`: the rules (`test/gem-minute.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:gem-minute` (Playwright's Chromium): whole games in a real browser.
