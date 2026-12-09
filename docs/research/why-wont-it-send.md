# Why won't it send?

## Item 113: Why won't it send?

**Real-world use.** Someone presses Send and it hangs, or fails with a strange error (Carl, 2026-12-08: "I sent a
transaction and it just got hung up and never sent. Is there something that allows a wallet to cancel a pending or
stuck transaction?"). They paste their address and see, in plain words, what is going on and when to try again.

**What exists (checked 2026-12-08).** Kondor shows the error of a failed send; explorers show sends once they are in
a block; our Mana calculator shows Mana. Nobody showed waiting sends or held Mana. Koinos itself has **no cancel**:
there is no replace-by-fee and a nonce cannot be reused while a transaction waits. A waiting transaction goes into a
block or is dropped by the node: koinos-mempool's `transaction-expiration` default is 120 seconds
(`TRANSACTION_EXPIRATION_DEFAULT` in `src/koinos_mempool.cpp`, commit 2aa415f). Our back-to-back research measured
that the Mana a waiting transaction holds stays held about 60 blocks after it lands.

**How it is built.**
- `readSendState` (read only, kit client): KOIN balance, `chain.get_account_rc`, `chain.get_account_nonce`,
  `mempool.get_reserved_account_rc` and `mempool.get_pending_nonce` (added to the kit's READ_METHODS). The two mempool
  reads are optional: a node that does not answer them still gives the Mana numbers.
- `diagnose`: waiting sends (pending nonce above the chain nonce), held Mana, no KOIN, not enough Mana for a send (the
  Mana calculator's measured KOIN send cost, 90% mark, or 0.05 KOIN) with the time to refill, KOIN busy as Mana.
  Verdict `ok`, `waiting` or `blocked`.
- The page has **Watch until clear**: it checks again every 10 seconds for up to 5 minutes and says when it is safe to
  send. A checklist covers the wallet side (Kondor locked, hidden window, wrong account or network).
