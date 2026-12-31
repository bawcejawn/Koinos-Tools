# Merge Rush

Drop matching gems so they join into bigger ones for 60 seconds. Your friend gets the same gems in the same order. No wallet, no sign-up.
Page: https://koinos-tools.pages.dev/merge-rush/

## How it works

- `src/merge-rush.js`: the rules. Falling gems, joins, chains, stars, the magnet, spills. No drawing, no clock, no `Math.random()`.
  `replay(board, drops, rng)` plays a finished game again and gives its score.
- `site/merge-rush/play/`: the game, full screen, made with the shared parts in `site/assets/dare.js`
  ([how they work](../../docs/dare-games.md)); `gems.js` draws the gems. `site/merge-rush/` is its tool page.
- A dare link holds the board, the score and the score at every five seconds (`paceText`, `readPace`), so the friend's score runs
  along live. A link with only the first two works too.
- With no dare in the link, everyone gets the same gems of the day. **New gems** deals a random board.
- No wallet, no node, no counter. The best score stays in the browser.
- `scripts/share-picture.js` draws `site/merge-rush/share.png`, the picture a sent link shows.

Changing any number in the rules changes what old dare links are worth: `test/merge-rush.test.js` holds a known game to notice it.

## Tests

- `npm test`: the rules (`test/merge-rush.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:merge-rush` (Playwright's Chromium): whole games in a real browser.
