# 2-of-3 multisig wallet

Research note, 2026-12-05, for roadmap item 38. Carl asked for a "2 of 3 multisig" template after the
launch-a-token template and the token lock.

## Item 38: 2-of-3 multisig wallet

### What already exists

- **Koinos authority model** ([docs.koinos.io: authority guide](https://docs.koinos.io/developers/guides/authority)):
  an account can be a contract that overrides `authorize`, so the contract decides what may be done in
  its name. That is the building block every Koinos multisig needs.
- **Koinos Box contracts** (`@koinosbox/contracts` 3.0.0, MIT): smart wallets (manuscript wallet,
  smart wallet allowance) that check ONE owner's signature (a Koinos or Ethereum key). No M-of-N wallet.
- **Other chains**: Gnosis Safe style multisigs: owners propose and confirm transactions on chain, and
  the last confirmation runs them. Also signature-collecting multisigs where all signatures go into one
  transaction.
- No ready Koinos multisig with a page was found.

### Design decisions

- **Approvals on chain, one signature per transaction.** A signature-collecting design (every owner signs
  the same transaction) needs the transaction passed between owners unchanged. Kondor rebuilds a
  transaction before it signs (nonce, Mana), so that does not work with the wallet Koinos people use.
  Here each owner sends a normal transaction: `propose` (counts as the proposer's approval), `approve`,
  `revoke`, `cancel`. The approval that reaches 2 runs the proposal's calls in the same transaction,
  paid with that owner's Mana. Two transactions in total for a send.
- **Fixed 2 of 3.** What Carl asked for, and the easiest to explain. Owners can be swapped (lost key)
  only by an approved proposal that calls the wallet's own `replace_owner`. Approvals from a removed
  owner stop counting.
- **Sealed, per-wallet contract.** Each multisig is its own address (so funds sit at an address the
  owners share). Uploaded with all three "authorizes" switches on; after `initialize`, `authorize`
  allows only the contract's own calls (made while an approved proposal runs). The key of the address
  becomes useless and the code can never change. Same proof of a clean start as the token lock
  (`initialize` refuses an address with earlier data and saves its transaction; the page checks it in
  `block_store`), because code uploaded to the address first could have written fake owners.
- **Generic calls, explained when known.** A proposal holds 1 to 5 contract calls, so the wallet can do
  anything a wallet can (send KOIN or tokens, vote, swap). The page explains a token transfer and an
  owner swap in plain words, decoding only with ABIs built into the repo; anything else is shown as an
  unknown call with a warning (never decoded with an ABI read from the chain).
- **Safety in the contract**: the proposal is marked done before its calls run (never twice); while
  calls run, every other method refuses (a called contract can not call back in); the wallet may call
  itself only for `replace_owner`; proposals can wait 1 minute to 30 days; a failing call reverts the
  whole transaction, so the proposal keeps waiting.

### Tests

`npm run test:multisig` on a real local chain: set up from the page code (wrong network, changed code,
bad owners refused), funding, the address key and a single owner can move nothing, token and KOIN
sends with 2 approvals, revoke, cancel, a failing call, every contract rule, a call-back attack, owner
swap, running out of time, a pre-loaded fake wallet, and the page in a browser with a stand-in Kondor.

### Review

Independent review before merge (rule 1): see the pull request.

## Version 2 (audit AB-032, AB-121)

The Dec 10 audit found two holes in version 1, which was never uploaded to mainnet:

- **AB-032**: the second approval ran the calls in the approving owner's own transaction, so their signature was
  in it. A proposal could then move that owner's own coins. Version 1 tried to refuse calls that name an owner,
  which is a list that can never be complete.
- **AB-121**: an approval named only a proposal number, so a lying node could show an owner other calls than the
  ones stored.

Version 2 (`koinos-tools-multisig/2`):

- `approve` carries the SHA-256 of the encoded `call_list` the owner reviewed; the wallet refuses a mismatch.
  Approving never runs anything.
- A proposal with 2 approvals runs through `execute`, in a transaction whose payer is the multisig itself and whose
  only signature is a throwaway key the page makes. The chain needs at least one signature; the multisig's
  `authorize(transaction_application)` pays only for exactly one `execute` call to itself, with no owner (and not its
  own old key) among the signers, Mana limit at most 10 KOIN, for a proposal that is ready, at most one paid try per
  proposal every 2 minutes (the try is written in `authorize`, which keeps its writes even if the run reverts).
- So no owner's signature is ever in the transaction where a proposal's calls run, and a call that tries to move an
  owner's coins is refused by the token itself. Tested on a real local chain in `tools/multisig/e2e`.
