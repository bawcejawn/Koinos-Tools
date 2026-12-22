# Address book and address safety check

Save Koinos addresses under your own names, and check any address or @name before you send to it.
Page: [`site/address-book/`](../../site/address-book/). Read only on the chain: no wallet, no key,
nothing is signed or sent.

## What the check looks at

| Check | Result |
| --- | --- |
| Looks like (same first 4 and last 3 letters, or first 3 and last 4) an address in your book, a known app or a verified token, but is a different address | red: address poisoning |
| A known copy of a real token (token list) | red |
| In your book | fine, with your name for it |
| Verified token, known app, system contract | fine / good to know |
| A contract on no list, or one whose code can be changed | amber, with the wallet safety scanner's findings |
| Never used (no history at all) | amber: often a typo |
| @names it has (Koinos Nicknames, mainnet) | good to know; a typed @name is looked up with the name lookup's look-alike warnings |
| First seen on Koinos less than 7 days ago (a plain wallet; item 73) | amber: a brand-new wallet, start small or use escrow on A Few Pools |
| Wallet age, last active, scam reports, @name | the **Before a deal** card (`src/trust.js`: two one-entry history reads, oldest and newest, and their block times) |
| A read that failed | amber, never "fine" |

It reuses the [token list](../token-list/), the [wallet safety scanner](../wallet-scanner/) (contract
facts, known apps), [names](../names/) (@names) and [wallet history](../wallet-history/) (the watch
list's latest activity).

## The book

Kept in the browser's `localStorage` under `koinos-tools.address-book.v1`, and in files the person
saves (format `koinos-address-book/1`):

```json
{ "standard": "koinos-address-book/1", "entries": [
  { "address": "1...", "label": "Mom", "note": "", "watch": true, "added": "2026-12-05" } ] }
```

Limits: 500 entries, 20 watched, names 60 characters, notes 200, files 256 KB. Names and notes are
cleaned to one plain line (no control or direction-changing characters). Every address is checked
(base58 and checksum) when read; bad entries are skipped and counted.

## Use from code

```js
import { checkAddress, makeKnowledge, resolveInput, MAINNET_CHAIN_ID } from './src/address-book.js';
const target = await resolveInput('@name or 1...', { url: 'https://api.koinos.io', chainId: MAINNET_CHAIN_ID });
const r = await checkAddress(target.address, { url: 'https://api.koinos.io', knowledge: makeKnowledge({ files }), ...target });
```

## Tests

- `npm test` runs `test/` (book rules, look-alikes, every check with a pretend node, page rules).
- `npm run test:address-book` (needs Docker): a real local chain on port 8410, then the page in
  Chromium: check, save, reload, watch list, save to a file and load it back.

## Address poisoning alarm (item 69)

`scanForPoisoning(url, owner, { book })` reads the wallet's recent history (read only, at most 10 pages) and
returns `{ found, scanned, complete }`; `findPoisoning(owner, items, { book })` is the pure part. Each found item:
`{ fake, real, realName, sentToFake, received, smallest, token, tx }`. On the page: "Did a scammer plant a fake
look-alikes", with the fake and the real address side by side and the different middle marked.
