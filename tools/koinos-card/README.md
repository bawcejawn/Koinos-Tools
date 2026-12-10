# My Koinos card

A one-page profile to share: @name, address, QR code, links and a tip button, instead of a long address.
Page: https://bawcejawn.github.io/Koinos-Tools/koinos-card/

## How it works

- `src/koinos-card.js`:
  - `checkCard(card)`, `cardLink(card)`, `readCardLink(search)`: the card lives in its link; text is cleaned, links are https only (at most 4).
  - `namesOnChain(reader, address)`: the @names that really belong to the address, from the Nicknames contract (read only, through `tools/kit/src/chain-read.js`). A link can never claim an @name.
  - `payLink(card, amount)`: a Pay me link (`tools/pay-links`) for the amount the visitor types.
- The page signs and sends nothing; everything from the link is shown as text.

## Tests

- `npm test`: the rules (`test/koinos-card.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:koinos-card` (Playwright's Chromium): make a card, open it, a faked @name, Pay me, a damaged link, no node.
