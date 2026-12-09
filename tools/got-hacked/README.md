# I think I got hacked

A calm numbered plan for the worst moment: cancel spending rights, make a new wallet, move what is left, check who
controls the account, see what happened and warn others. Each step opens the Koinos Tools page that does it.
Page: https://bawcejawn.github.io/Koinos-Tools/got-hacked/

## How it works

- `src/got-hacked.js`: the plan (`PLAN`), `planLinks(address)` (each step's page, with `?address=` where the page
  takes one) and `readAddress` (checked with no network read).
- The page reads nothing from a node, stores nothing (ticks last while it is open) and signs nothing: every cancel
  or send happens on the linked page, in the person's own wallet, after its preview.

## Tests

- `npm test`: the plan and its links (`test/got-hacked.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:got-hacked` (Playwright's Chromium): the page in a real browser, reading nothing from outside.
