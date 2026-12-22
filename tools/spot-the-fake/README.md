# Spot the fake

Ten quick rounds: two tokens, addresses, @names or websites side by side, pick the real one. Uses real look-alikes
from the token list.
Page: https://koinos-tools.pages.dev/spot-the-fake/

## How it works

- `src/spot-the-fake.js`: `makeRounds({ tokenList, sameNames, seed })` builds ten fair rounds (exactly one real
  option each) from `site/token-list/mainnet.json` and `same-names.json`. `daySeed()` gives today's ten. `result(answers)`
  gives the score and a share text.
- The page reads only those two files from this site: no node, no wallet, nothing signed. Results are kept in this
  browser only (`site/assets/play.js`), one a day for each edition.
- `src/everyday.js`: the scam text quiz (texts, emails, DMs), 3 to 5 real messages in every ten; it loads nothing.

## Tests

- `npm test`: the rounds (`test/spot-the-fake.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:spot-the-fake` (Playwright's Chromium): play all ten rounds, replay a seed, a missing token list.
