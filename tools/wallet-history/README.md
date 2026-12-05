# Wallet history in plain words

What happened to any Koinos address, newest first, in sentences: "Sent 2.5 KOIN to Mom", "Received
20 VHP", "Swapped 10 KOIN for 300 KAN on KoinDX", "Allowed an app to spend all of your KOIN",
"A transaction you sent failed". Read only: nothing here signs or sends anything, and no key is used.

It is not another block explorer. Each entry links to the [transaction explainer](../tx-explainer/)
(on this site) and, on mainnet, to KoinosScan for the full details.

- **Page:** https://bawcejawn.github.io/Koinos-Tools/wallet-history/ ([`site/wallet-history/`](../../site/wallet-history/))

## What it says

| What happened (from the wallet's side) | In words | Marked |
|---|---|---|
| A token left the wallet | Sent 2 TKN to Bob (1abcd…wxyz) | Amber when someone else sent it, using an allowance |
| A token arrived | Received 5 KOIN from …, or (newly created) for a mint | Grey: an unasked-for token that is not verified. Red: a copy of a real token |
| Tokens out and in, in a transaction the wallet sent | Swapped 10 KOIN for 300 KAN on KoinDX swap | Red when a token is a copy |
| The same token out and back (arbitrage) | Traded 3 X in a loop and gained 0.009 X | |
| KOIN burned and VHP made | Burned 10 KOIN for 10 VHP (for block production) | |
| An allowance | Allowed X to spend 1 TKN / all of your TKN (no limit); Cancelled the allowance | Amber when unlimited; grey when the spender is unknown |
| A block the address made | Made block 41658967: earned 4.26 KOIN, used 4.1 VHP | |
| A failed transaction | A transaction you sent failed (Mana it still used) | Amber |
| Code uploaded, other calls | Put contract code on this account; Used `function` on App | |

Also: who paid the Mana when it was not the wallet (free Mana services), and the Mana used.

## How it reads

- `account_history.get_account_history`, 25 entries per page, newest first; older pages start below the
  lowest sequence number read.
- Dates: one `transaction_store.get_transactions_by_id` and one `block_store.get_blocks_by_id` per page.
  A transaction listed in two blocks (a lost fork) gets the date of the block the node has. The local
  test chain kit has no transaction store, so dates are not shown there.
- Token moves: the receipt's token events, read with the token standard's fixed layout
  (`transfer`: from, to, value; `mint`: to, value; `burn`: from, value; `approve`: owner, spender,
  value). The event name's prefix and an `_event` ending do not matter; a value that is not a number
  (an NFT id) is not a token move. No ABI from the chain is ever used.
- Names: the person's own labels (from the address book), then the
  [token list](../../site/token-list/mainnet.json), the upgrade watch list and known apps (the wallet
  scanner's lists), then the short address. Function names only from the checked
  [ABI registry](../../site/abi-registry/registry.json).
- Every node call goes through the read-only helpers of `tools/upgrade-transparency` and
  `tools/wallet-scanner`, which refuse any method not on their read lists.

## Spreadsheet (CSV)

One row per token movement: date, what happened, direction, amount (negative when it left), token,
token address, other address, Mana used, failed, transaction id. A cell that starts with `=`, `+`, `-`,
`@`, a tab or a return gets an apostrophe in front (plain numbers like `-2.5` stay numbers), so a token
symbol or a label written by anyone cannot run as a spreadsheet formula.

## Use it in your own code

```js
import { loadAbiNames, loadHistory, makeContext, toCsv } from './history.js';
import { loadSiteFiles } from '../../wallet-scanner/src/scanner.js';

const { files, notes } = await loadSiteFiles();
const { registry, abis } = await loadAbiNames();
const ctx = makeContext({ files, notes, registry, abis, book: [{ address: '1...', label: 'Mom' }], chain: { url: 'https://api.koinos.io' } });
let page = await loadHistory('https://api.koinos.io', '1...', ctx);
page.items[0].words; // { title, lines, level, moves, mana, paidBy, failed, tags }
page = await loadHistory('https://api.koinos.io', '1...', ctx, { before: page.next }); // older
```

No dependencies; runs in Node 22+ and in the browser.

## Tests

- `test/` (part of `npm test`): real mainnet history captured read only on 2026-12-05
  (`test/fixtures/`: multi-hop swaps, a swap paid by a free Mana service, a trade in a loop, a block
  producer's block), made-up cases for every sentence and warning, paging, dates, a node without
  history, hostile sizes, CSV formula safety, and the page's safety rules.
- `e2e/wallet-history.e2e.js` (`npm run test:wallet-history`, needs Docker): a transfer and two
  allowances on a local chain, read back in words, then the page in a real browser (filter, links,
  CSV download, typo check, read calls only).
