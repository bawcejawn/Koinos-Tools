# Easter egg hunt

Eggs hidden around the site hold real tokens that the owner can top up at any time. Find one, claim it once with your own wallet, and the reward can shrink with every find.
Page: https://bawcejawn.github.io/Koinos-Tools/egg-hunt/

## How it works

- `src/egg-hunt.js`: the rules and the plain-words "Check before you sign" lines.
- TODO(new-tool): what it reads, from where, and what it never does.

## Tests

- `npm test`: the rules (`test/egg-hunt.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:egg-hunt` (Playwright's Chromium): the page in a real browser, with a pretend node.
