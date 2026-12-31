# Add a Beat

Tap a rhythm that joins a looping song, then send it on. Each friend adds one layer. No wallet, no sign-up.
Page: https://koinos-tools.pages.dev/add-a-beat/

## How it works

- `src/song.js`: what a song is, which notes fit, where a tap lands, and the text of a song in a link. No sound, no page.
- `src/synth.js`: every sound, made from waves and noise. No recordings.
- `site/add-a-beat/play/`: the game, full screen, made with the shared parts in `site/assets/dare.js`
  ([how they work](../../docs/dare-games.md)). `site/add-a-beat/` is its tool page.
- Links people sent must keep working: never change the order of `INSTRUMENTS`, their pads or `MOODS`, or the text format.
- No wallet, no node, no counter.
- `scripts/share-picture.js` draws `site/add-a-beat/share.png`, the picture a sent link shows.

## Tests

- `npm test`: the song rules (`test/song.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:add-a-beat` (Playwright's Chromium): the game in a real browser, and how loud every sound is.
