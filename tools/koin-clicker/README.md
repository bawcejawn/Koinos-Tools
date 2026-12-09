# Koin clicker daily

Tap a big KOIN coin for 30 seconds. Every tap uses 1 Mana from a bar that refills by itself, so a steady rhythm
beats mashing, just like sending on Koinos. Now and then the coin turns gold and a tap is worth 5.
Page: https://bawcejawn.github.io/Koinos-Tools/koin-clicker/

## How it works

- `src/koin-clicker.js`: the rules as pure functions of time: `newGame`, `tap`, `view`, `manaAt`, `goldWindows`
  (from the seed: today's date, the same for everyone), `result` (score, a Mana lesson, share text) and `readBest`.
- The bar holds 20 Mana and refills 5 a second. A tap on an empty bar scores nothing.
- It reads nothing from a node and signs nothing. The page keeps today's best in this browser only
  (`koinos-tools.koin-clicker.best.v1`: `{ day, best }`, no address). Saving on chain waits for the game kit (item 112).

## Tests

- `npm test`: the rules (`test/koin-clicker.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:koin-clicker` (Playwright's Chromium): the page with a fake clock; every request outside the site is blocked.
