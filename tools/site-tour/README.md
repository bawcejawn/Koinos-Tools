# Guided tour

An optional step-by-step tour for newcomers: what Koinos Tools can do, how to pick and make a wallet, connect it,
stay safe, pay, trade, play and learn. Nothing forced: skip any step, try each thing in a new tab.
Page: https://bawcejawn.github.io/Koinos-Tools/site-tour/

## How it works

- `src/site-tour.js`: the stops (`STOPS`: title, what it is, what to look for, "try it" links), `readingTime`,
  `stopFromLink` (`?stop=3` or `?stop=connect`) and `linkOf`, which refuses a link to a tool that is not live or a
  site that is not https.
- The page shows one stop at a time with Back / Next, a progress bar and a button per stop. The Connect stop opens the
  site's own wallet menu (`site/assets/wallet.js`) and shows the connected address when the wallet shares it.
- It reads nothing from the chain, saves nothing and signs nothing. Every link opens in a new tab.

## Tests

- `npm test`: the stops and their links (`test/site-tour.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:site-tour` (Playwright's Chromium): the page in a real browser.
