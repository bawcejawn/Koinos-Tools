# Mana budget helper

One function an app calls to tell a player how many actions their Mana allows now, and when more come.
Page: https://bawcejawn.github.io/Koinos-Tools/mana-budget/

## How it works

- `src/mana-budget.js`:
  - `manaBudget(reader, address, { cost })` reads the wallet's KOIN balance and Mana through the starter kit's
    read-only client and returns `{ left, perDay, nextInMs, fullInMs, enough, ... }`. `cost` is in rc
    (100,000,000 rc = 1 Mana).
  - `budgetFrom({ koin, mana }, cost)` does the same math with numbers you already have, no reads.
  - `budgetText(budget, { action: 'move' })` is the plain line to show: "You can make 41 moves now. 1 more every 3 min."
  - `refillEveryMs`, `budgetAfter` (for a refill bar) and `koinForDaily(cost, count)`.
- The math is the Mana calculator's (`tools/mana-calculator/src/mana.js`): Mana is up to your KOIN, and used Mana
  comes back evenly over 5 days. It never signs or sends anything.

## Tests

- `npm test`: the math and reads with a pretend fetch (`test/mana-budget.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:mana-budget` (Playwright's Chromium): the page in a real browser, with a pretend node.
