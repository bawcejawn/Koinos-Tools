# Pay me links

Ask for a payment with a link or QR code: "Pay 5 KOIN to @sam for one loaf". The payer opens it, checks
a preview and pays in their own wallet (Kondor). Anyone with the link sees Paid or Not paid yet, read
from the chain. No server, no sign-up.
Page: https://koinos-tools.pages.dev/pay-links/

## How it works

- `src/request.js` (read only, no dependencies): makes and checks links (`checkRequest`, `requestLink`,
  `readRequestLink`), reads the token and amount (`readRequestToken`), checks an @name still points to
  the link's address (`checkPayee`), and finds the payment in the payee's history (`findPayment`): a
  transfer of that token, to that address, with the memo `pay:<request number>`, that did not fail.
  What the token's transfer event says arrived is what counts.
- `src/pay.js` (koilib, built-in token ABI only): builds ONE transfer with the memo, sizes the Mana with a
  free dry run, checks every transaction the wallet hands back field by field, sends it, and confirms it
  in the payee's history. A request that is already paid is refused. This code never sees a key.
  What was sent is kept in this browser (`updateSent`: transaction, time, block, amount), so a reload or another tab
  never asks for the same money while a node's history is behind.
- The page reuses the address book (pick a saved contact, check the payee for look-alike addresses,
  save a payee) and @names.

## Use it in code

```js
import { checkRequest, findPayment, newRequestId, readRequestToken, requestLink } from './src/request.js';

const req = await checkRequest({ to: '1YourShopAddress...', amount: '5', note: 'One loaf', id: newRequestId() });
console.log(requestLink(req));
const { raw } = await readRequestToken('https://api.koinos.io', req);
console.log((await findPayment('https://api.koinos.io', req, raw)).status); // paid, part or unpaid
```

Any wallet that can set a transfer memo can pay a link by hand: send the amount to the address with the
memo `pay:` followed by the link's `id`.

## Tests

- `npm test`: links, amounts, notes, payments found or not (wrong token, payee, memo, failed transaction,
  taxed token, paging), moved @names, and page safety checks.
- `npm run test:pay-links` (Docker): real payments on a local chain, a part payment, a wallet that swaps
  the receiver caught before sending, double payments refused, then the page in a real browser with a
  stand-in Kondor. Never touches mainnet.
