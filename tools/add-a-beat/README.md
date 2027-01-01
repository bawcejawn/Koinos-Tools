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
- `learn` in `song.js` finds the phone's sound delay from the taps; the page keeps it in localStorage (`koinos-tools.add-a-beat.delay`).
- `GUIDES` are the rhythms the pads light up with. They may change at any time: links don't hold them.
- Small surprises that need no explaining: eight taps in a row on the beat bring fever, a pad held down rolls, and the sixth
  part makes the whole song build up once, part by part.
- Mix it (`jam` in the page) loops the song for good, with parts to switch off, two effects to hold and a drop. Save video there films the mix.
- The end screen has no "Next game" link, unlike the sister games: Carl wants people to stay with the song (2026-12-31).
- A signed part keeps up to 8 plain letters (`cleanName`) in the link.
- Save video films whole rounds of the song (30 to 45 seconds, 720 x 1280; `videoSteps`) on a hidden canvas with `MediaRecorder`. It is an MP4 where the browser
  can make one, otherwise WebM, and nothing is uploaded. The button is hidden where it can't work.
  The screen is kept on while it films (`navigator.wakeLock`), where the phone allows that.
- `scripts/share-picture.js` draws `site/add-a-beat/share.png`, the picture a sent link shows.

## Tests

- `npm test`: the song rules (`test/song.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:add-a-beat` (Playwright's Chromium): the game in a real browser, and how loud every sound is.
