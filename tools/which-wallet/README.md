# Which wallet should I use?

Kondor, Koin Vault and other Koinos wallets compared in plain words: what each does, phone or computer, and how to stay safe.
Page: https://bawcejawn.github.io/Koinos-Tools/which-wallet/

## How it works

- `src/which-wallet.js`: reads the chain through the starter kit's read-only client (`tools/kit/src/chain-read.js`) and works out what the page shows.
- `WALLETS`: Kondor, KOIN Vault, Pocket Signer, the picture book's guest wallet and the Koinos CLI, each with where it runs, how you get back in,
  what is good, how to start and the honest catch. `QUESTIONS` + `recommend(answers)`: three questions (device,
  backup, first use) give a pick and a second wallet worth having. `RULES`: five safety rules. `CHECKED`: the date.
- No network, no storage, nothing signed. The page shows text only (textContent); wallet links open in a new tab.
- Sources are in `docs/research/which-wallet.md`. We are not paid by any wallet.

## Tests

- `npm test`: the rules (`test/which-wallet.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:which-wallet` (Playwright's Chromium): the page in a real browser, with a pretend node.
