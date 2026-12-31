# Games you send to a friend

Chain Pop, Think Alike, Copy My Shot, Merge Rush and Add a Beat share these parts, so they feel like one family.
A friend taps a link and is playing: no header, no wallet, no sign-up, no crypto words.

## Two pages for each game

| Address | What it is |
| --- | --- |
| `site/<id>/play/` | The game alone, full screen. **Dare links open this one.** It loads `../../assets/dare.css` and its own `app.js`, never `wallet.js`. |
| `site/<id>/` | The usual tool page (What it is, Why it matters, How to use it) with one big **Play** link to `play/`. |

The rules of the game live in `tools/<id>/src/<id>.js`, with no drawing and no clock, so Node can test them.
`site/chain-pop/` is the example to copy.

## The shared parts: `site/assets/dare.js`

- **The same board for both.** `newBoard()` names one, `rng(name)` deals it. Never use `Math.random()` for anything that changes the
  score. In rules that move things use only `+ - * /` and `Math.sqrt`: `Math.sin`, `cos`, `pow` and `exp` can differ between phones.
- **The link.** `dareLink(board, score)` makes it, `readScoreDare(location.hash, max)` reads it. Something else to send? Up to six
  fields of `A-Z a-z 0-9 - _`, 600 characters each: `dareLink(song)` and `readDare(location.hash)`. A link that was cut off reads as null: start a
  normal game then. Check every field you read, because anyone can write a link.
- **The frame.** `stage()` gives the score line, the hint, the sound button and the result card with the Dare button.
- **Time.** `loop(tick, draw)` runs `tick` exactly 60 times a second, on every phone. `fit(canvas, w, h)` sizes the board.
- **Sound.** `note(step)` climbs a scale, `boom()`, `cheer()`. Making your own: `sounds()` gives `{ audio, out }`.

## Rules

1. The first tap is the game, or one word (Start) before it. Explain in at most ten words, on the board.
2. Something good happens on every tap, and no round ends with nothing.
3. Under a minute. "Again" is one tap away.
4. Losing to a friend makes **Try again** the filled button; winning makes it **Send it back**.
5. Sound is on from the first tap; the button to turn it off is always in sight, and Off is remembered for all five games.
6. Works at 320 pixels wide, with a keyboard, and with less motion for people who ask their device for that.
7. Scores in a link are only what the link says. Fine for fun, never for prizes.
8. Nothing is counted or sent anywhere. A play counter needs Carl's yes first.
