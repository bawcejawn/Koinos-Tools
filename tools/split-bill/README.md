# Split the bill

One link for a shared bill: "Pizza, 120 KOIN to @jo: Sam 40, Lee 40, Ana 40". Each person taps their
name and pays their share in their own wallet. Anyone with the link sees who has paid, read from the
chain. No server, no sign-up.
Page: https://bawcejawn.github.io/Koinos-Tools/split-bill/

## How it works

- `src/split.js` (read only, no dependencies): reads the "who is in" list (`readPeople`), works out the
  shares (`shareAmounts`, `splitEvenly`: leftovers go one unit at a time to the first people), makes and
  checks bill links (`makeBill`, `billLink`, `readBillLink`), and reads who has paid with one pass over
  the receiver's history (`billStatus`).
- Every share is a Pay me link (`shareRequest`, `shareLink`): paying happens on the Pay me links page,
  with its preview and checks (`tools/pay-links`). This tool builds no transaction.

## Use it in code

```js
import { billLink, billStatus, makeBill, readPeople, shareAmounts } from './src/split.js';

const people = readPeople('Sam\nLee\nAna: 50');
const { shares } = shareAmounts(people, '120', 8);
const bill = await makeBill({ to: '1YourAddress...', note: 'Pizza', people, amounts: shares, decimals: 8 });
console.log(billLink(bill));
console.log((await billStatus('https://api.koinos.io', bill, 8)).paidCount);
```

## Tests

- `npm test`: shares always add up, people lists, link round trips and damaged links, who paid
  (part payments, failed transactions, other tokens and memos), and page safety checks.
- `npm run test:split-bill` (Playwright's Chromium): the page in a real browser with a pretend node:
  split a bill, open it, see paid / part paid / not paid, and each "Pay my share" opening the right
  Pay me link.
