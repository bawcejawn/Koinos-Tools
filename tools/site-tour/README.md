# Guided tour

An optional step-by-step tour for newcomers: what Koinos Tools can do, how to pick and make a wallet, connect it,
stay safe, pay, trade, play and learn. Nothing forced: skip any step, try each thing in a new tab.
Page: https://koinos-tools.pages.dev/site-tour/

## How it works

- `src/site-tour.js`: the stops (`STOPS`: title, what it is, what to look for, "try it" links), `readingTime`,
  `stopFromLink` (`?stop=3` or `?stop=connect`) and `linkOf`, which refuses a link to a tool that is not live or a
  site that is not https.
- The page shows one stop at a time with Back / Next, a progress bar and a button per stop. The Connect stop opens the
  site's own wallet menu (`site/assets/wallet.js`) and shows the connected address when the wallet shares it.
- It reads nothing from the chain, saves nothing and signs nothing. Every link opens in a new tab.

## Journeys (item 135)

- `src/journeys.js`: five short paths for one goal each (stay safe, check a token, get paid, run a community, build an
  app). Each step is a live tool and one plain "do this here" line.
- The tour page shows a card per journey; a step opens the tool's own page with `?journey=<id>.<n>`. The site shell
  (`site/assets/shell.js`) then loads `site/assets/journey-bar.js`, which shows "Step 2 of 5", what to do, Back, Next
  and Leave journey on top of the tool. A step link on any other page shows nothing. No storage, no network.

## Tests

- `npm test`: the stops and their links (`test/site-tour.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:site-tour` (Playwright's Chromium): the page in a real browser, and a journey from start to Done.
