# Spot the fake

Ten quick rounds: two tokens, addresses, @names or websites side by side, pick the real one. Uses real look-alikes
from the token list.
Page: https://bawcejawn.github.io/Koinos-Tools/spot-the-fake/

## How it works

- `src/spot-the-fake.js`: `makeRounds({ tokenList, sameNames, seed })` builds ten fair rounds (exactly one real
  option each) from `site/token-list/mainnet.json` and `same-names.json`. `daySeed()` gives today's ten. `result(answers)`
  gives the score and a share text.
- The page reads only those two files from this site: no node, no wallet, nothing signed or saved.

## Tests

- `npm test`: the rounds (`test/spot-the-fake.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:spot-the-fake` (Playwright's Chromium): play all ten rounds, replay a seed, a missing token list.
