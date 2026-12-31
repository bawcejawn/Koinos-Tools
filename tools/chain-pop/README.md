# Chain Pop

A 30-second game: tap once and the pop spreads from dot to dot. Send a friend the same dots and dare them to beat your score. No wallet, no sign-up.
Page: https://koinos-tools.pages.dev/chain-pop/

## How it works

- `src/chain-pop.js`: the rules. Drifting dots, one tap, a pop that spreads. No drawing, no clock, no `Math.random()`.
- `site/chain-pop/play/`: the game, full screen, made with the shared parts in `site/assets/dare.js`
  ([how they work](../../docs/dare-games.md)). `site/chain-pop/` is its tool page.
- With no dare in the link, everyone gets the same board of the day. **New dots** deals a random one.
- No wallet, no node, no counter. The best score stays in the browser.
- `scripts/share-picture.js` draws `site/chain-pop/share.png`, the picture a sent link shows.

## Tests

- `npm test`: the rules (`test/chain-pop.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:chain-pop` (Playwright's Chromium): the page in a real browser.
