# Dot Domino

A 30-second game: tap once and the pop spreads from dot to dot. Send a friend the same dots and dare them to beat your score. No wallet, no sign-up.
Page: https://koinos-tools.pages.dev/dot-domino/

## How it works

- `src/dot-domino.js`: the rules. Drifting dots, one tap, a pop that spreads. No drawing, no clock, no `Math.random()`.
- `site/dot-domino/play/`: the game, full screen, made with the shared parts in `site/assets/dare.js`
  ([how they work](../../docs/dare-games.md)). `site/dot-domino/` is its tool page.
- With no dare in the link, everyone gets the same board of the day. **New dots** deals a random one.
- A dare link holds the board and the three taps, never a score: `replay()` plays them again. That gives the friend a live race, the spot you
  tapped (shown after their own tap) and **Watch their game**. Changing any rule changes old links, so don't once this is live.
- No wallet, no node, no counter. The best score stays in the browser.
- `scripts/share-picture.js` draws `site/dot-domino/share.png`, the picture a sent link shows.

## Tests

- `npm test`: the rules (`test/dot-domino.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:dot-domino` (Playwright's Chromium): the page in a real browser.
