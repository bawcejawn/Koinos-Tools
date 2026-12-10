# Everyday wallet tools: address book, history and portfolio

Carl approved three everyday tools on 2026-12-05, after the first build list was finished. He asked
for no new block explorer (Koinos already has about three), so these tools link to the explorers for
full details and tell the story from the wallet's side instead. All three are read only: no wallet,
no key, nothing signed or sent.

What we checked before building: the Koinos explorers (KoinosScan and others), the wallets (Kondor,
Konio), docs.koinos.io, npm and GitHub, and the notes on Carl's own repos in
[a-few-pools-reuse.md](a-few-pools-reuse.md) and [new-tools-sources.md](new-tools-sources.md).

## Item 28: Wallet history in plain words

**Community**
- The explorers list every transaction of an address, with the raw operations and events. They do not
  say "you swapped 10 KOIN for 300 KAN" or "someone else paid the Mana", and they are made for one
  transaction at a time.
- Wallets show recent activity for your own wallet only.
- Nothing found that reads any address's history in sentences or saves it as a spreadsheet.

**In Carl's repos**
- A Few Pools `js/chart-history.js` reads account history page by page and checks what it read before
  trusting it. The same paging idea is used here (newest first, then older from the lowest sequence
  number).

**What we learned from real mainnet history (read only, 2026-12-05)**
- An entry is either a transaction (`trx`: the transaction and its receipt) or a block the address
  made (`block`: header and receipt). Block producers get one entry per block: VHP burned, KOIN minted.
- Token event names differ: most tokens use `token.transfer_event`, some `token.transfer` (no
  `_event`), some their own prefix. Only the last part can be trusted, and only the token standard's
  fields are read (from, to, value). A value that is not a number (an NFT id) is not a token move.
- Many swaps are paid by a free Mana service: the header's `payer` is the service and `payee` is the
  wallet. The page says who paid.
- A transaction can be listed in two blocks (a fork that lost). Ask for all of them and use the one
  the node has.
- `transaction_store` (for dates) is on public nodes but not on the local test chain kit: the history
  still shows there, without dates.

**Plan (built)**
- Plain sentences from the token events and the calls, with names from this site's lists and the
  person's own labels. Links to the transaction explainer and to an explorer. A filter, paging and a
  CSV download (cells that could run as spreadsheet formulas are made harmless).

## Item 29: Portfolio

**Community**
- No Koinos portfolio page found. Explorers show token balances of one address. Wallets show balances
  of their own accounts, with prices for a few tokens.
- Generic portfolio trackers (other chains) do not read Koinos tokens.

**In Carl's repos**
- A Few Pools `js/koinprice.js`: price from several pools, weighted by how much money each holds,
  ignoring thin pools, because one small trade moved a thin pool's KOIN price by 17%. Its method is
  already in this repo (the fair price tool, `tools/twap-price/src/aggregate.js`).

**Plan**
- Balances of every token a wallet holds (tokens seen in its history, KOIN, VHP and any typed in), for
  one or several wallets added up. Values in KOIN from KoinDX pools, and in US dollars from the KOIN
  pools against the bridged dollar tokens, all read from the chain. Show what selling would really
  pay, not just the pool price, and never count look-alike tokens in the total.

## Item 30: Address book and "is this address safe?"

**Community**
- Kondor and other wallets keep saved addresses inside the wallet. There is no shared way to check an
  address before sending to it.
- On other chains, "address poisoning" (a look-alike address with the same first and last letters, sent
  to you so it shows up in your history) is a common way to steal. Nothing on Koinos warns about it.

**Plan**
- A list of saved addresses with your own labels, kept only in this browser, with a file to save and
  load it. Any address (or @name) can be checked: is it a plain wallet or a contract, a known app or
  token, a copy of one, verified code, who may change its code, has it ever been used, and does it look
  like one of your saved addresses without being it. Uses the wallet scanner, the token list and the
  name lookup. The history and portfolio pages show your labels.

## Item 72: Revoke many at once

**Real-world use.** A wallet that tried many apps often has a dozen approvals or more, several of them unlimited.
Cancelling them one by one means two Kondor pop-ups each.

**What exists (checked 2026-12-08).** The allowance checker (item 3) already put up to 10 cancels in one transaction.
Nothing on Koinos (Kondor, Koin Vault, KoinosScan) cancels approvals in bulk. On other chains, revoke.cash batches
revokes the same way: one transaction per batch, signed in the person's own wallet. No code is copied.

**How it is built.** The upgrade stays inside the allowance checker:
- Quick picks: tick every unlimited approval, all of them, or none, in one click.
- More than 10: `revokeInBatches` splits the list into transactions of 10 (`revokeBatches`, at most 100 in one go) and runs
  the same reviewed `revokeAllowances` for each one, one after another. Every batch keeps every check (signer is the
  owner, network, exact operations, dry run for the Mana limit, the signed transaction compared before sending, each
  allowance read back).
- It stops at the first batch that fails or that the person refuses in Kondor. Rows cancelled by earlier batches are
  marked at once, and the message says how many were already cancelled and that the rest were not sent.
- Why not one big transaction: a transaction with more operations needs more Mana at once and grows past the size
  limits we found on Koinos; 10 per transaction was measured on the local chain in item 3.

## Item 69: Address poisoning alarm

What exists: the address check already warned when ONE address looks like a saved contact. Wallets on other chains
(and explorers like Etherscan) hide zero-value transfers or label "address poisoning"; nothing on Koinos scans a
wallet's history for it. Built on our own address check (`looksAlike`) and wallet history reader; nothing copied.

- `tools/address-book/src/poisoning.js`: reads up to 10 pages (500 entries) of the wallet's history, newest first.
  Real contacts = addresses the wallet SENT to, plus the address book. Every other address in the history that
  starts and ends like a contact (4+3 or 3+4 letters, `looksAlike`) is flagged, with how many transfers came from it
  and the smallest (scammers send 0 or dust). If the wallet already sent to the look-alike, it is listed first.
- Two look-alikes the wallet both sent to: the one in the book, else the one sent to more often, counts as real; a
  tie is shown once.
- A real look-alike can't be made on the local test chain (about 10^12 tries), so the browser test uses a pretend
  node with crafted look-alike addresses in the real account-history layout.

## Item 73: Wallet trust check (part of the address check)

Before a person-to-person deal, the address check now shows a **Before a deal** card: how old the wallet is, when it
was last active, scam reports (item 71) and its @name.

- **Prior art:** on other chains, explorers and wallets show "first funded" and "last active" dates, and OTC desks ask
  for a wallet's age before a deal; Koinos explorers show the history but not the age in one line. Nothing to reuse.
- **How:** two `account_history.get_account_history` reads of one entry each (newest first, then `ascending` from
  seq 0), and the times of their blocks through `transaction_store` and `block_store` (the wallet history's
  `addTimes`). No extra reads for an address with no history.
- **Rules:** a plain wallet first seen less than 7 days ago is amber ("start with a small amount, or use escrow on
  A Few Pools"); under 30 days is a note. A contract's age is only a note. A failed read says so and is never "fine".
  Escrow itself stays on A Few Pools (Carl, 2026-12-06).
