# Copy My Shot

Flick a ball off the walls into the hoop, then send the same shot to a friend, who must make it too. No wallet, no sign-up.
Page: https://koinos-tools.pages.dev/copy-my-shot/

## How it works

- `src/copy-my-shot.js`: the rules and the twenty courts. No drawing, no clock, no `Math.random()`.
- `site/copy-my-shot/play/`: the game, full screen, made with the shared parts in `site/assets/dare.js`
  ([how they work](../../docs/dare-games.md)). `site/copy-my-shot/` is its tool page.
- A dare link holds the court, the pull and the points in the match. The page plays the shot again; one that misses is no dare.
- **Never change a court or a number in the rules once they are live**: links already sent would play out differently. Add courts at the end.
- No wallet, no node, no counter. The last court, the stars and the day of the last copied Today's shot stay in the browser.
- `scripts/share-picture.js` draws `site/copy-my-shot/share.png`, the picture a sent link shows.
- `scripts/fingerprint.js` checks that an engine plays every shot the same, to the last bit.

## Tests

- `npm test`: the rules (`test/copy-my-shot.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:copy-my-shot` (Playwright's Chromium): the page in a real browser.
