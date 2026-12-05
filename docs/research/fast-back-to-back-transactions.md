# Faster back-to-back transactions on Koinos

Research for roadmap item 18: can one account send its next transaction before the last one is in
a block? Written 2026-12-05. Everything here was measured on this repo's local test chain
(koinos chain v1.5.2, mempool v1.5.0, the versions mainnet nodes run) by
[`tools/fast-tx-research/e2e/fast-tx.e2e.js`](../../tools/fast-tx-research/e2e/fast-tx.e2e.js),
and checked against the node source code at the commits linked below. Nothing was sent to mainnet.

## Short answer

**Yes, Koinos already shipped it.** Since koinos chain v1.4.0 and mempool v1.5.0 (both released in
February 2025), a node accepts
up to 10 waiting transactions per account, as long as each one uses the next nonce after the ones
already waiting. What is missing is on the app side: koilib (the main JavaScript library) still
takes the nonce from the last block, so its second quick transaction is refused. Two node details
also get in the way: Mana stays held for about 3 minutes, and a dry run can't see the waiting
transactions.

So the plan is mostly client-side, works today, and is built and tested here
([`tools/fast-tx-research`](../../tools/fast-tx-research/)). Two small node changes are written up as
a proposal for later ([docs/upstream/koinos-node-proposal.md](../upstream/koinos-node-proposal.md)).

## What Koinos already has

| Piece | Where | Since |
|---|---|---|
| `mempool.get_pending_nonce`: the highest nonce of the account's waiting transactions | koinos-mempool PR 105 (Oct 2024) | mempool v1.5.0 (Feb 2025) |
| The chain checks a new transaction's nonce against that pending nonce, not the last block's | koinos-chain PR 844 (Oct 2024) | chain v1.4.0 (Feb 2025) |
| At most 10 waiting transactions per account (`pending-transaction-limit`, code -206) | koinos-chain PR 850 (Jan 2025) | chain v1.4.0 |
| `mempool.get_reserved_account_rc`: Mana held for waiting transactions | koinos-mempool PR 102 (Apr 2024) | mempool v1.4.0 |
| `mempool.get_pending_transaction_count` | koinos-mempool PR 112 | mempool v1.5.0 |

Source read at [koinos-chain v1.5.2](https://github.com/koinos/koinos-chain/tree/0ae99eced8b585c4145424e9c2a28f667796cc66)
(`src/koinos/chain/controller.cpp`, `submit_transaction`; `system_calls.cpp`, `verify_account_nonce`)
and [koinos-mempool master](https://github.com/koinos/koinos-mempool/tree/2aa415fc75fd40038509f06e66688ab505cf8df8)
(`src/koinos/mempool/mempool.cpp`).

Community libraries: koilib 10.0.0 (`Provider.getNextNonce`) reads `chain.get_account_nonce`
only. Kondor and the other wallets sign what the app builds. No library found that uses
`get_pending_nonce`. A Few Pools' bot waits one block between transactions (see
[a-few-pools-reuse.md](a-few-pools-reuse.md), item 18).

## What we measured

Each line is an assertion in the end-to-end test, except the timing in 7, which the test only
prints. Blocks were paused while a test filled the mempool, so "before the next block" is exact.

1. **koilib's second transaction is refused.** Its nonce comes from the last block, so it is the
   same as the waiting one: `invalid account nonce`, code -201.
2. **The pending nonce + 1 is accepted.** A gap (pending + 2) is refused with -201.
3. **10 per account.** Ten waiting transactions are accepted; the 11th gets
   `pending transaction limit exceeded`, code -206. All ten went into the next block.
4. **A dry run uses the chain nonce.** `broadcast: false` with the pending nonce + 1 is refused
   (-201); with the chain nonce + 1 it works. So the Mana estimate must use the chain nonce, and the
   real send the pending one.
5. **Mana stays held for 60 blocks.** Three waiting transactions with a 0.05 Mana limit each held
   0.15 Mana. After the block, the Mana they really used was taken from the account, and the full
   0.15 was **still held** 59 blocks later. It was released at 61. On mainnet that is about 3
   minutes during which the account has less Mana than it should.
6. **Transactions are checked against the last block, not against the waiting ones.**
   - Bob can't pass on tokens that are still on their way to him: the node refuses it (the
     transaction fails its check, nothing is sent).
   - Alice can send the same 90 tokens twice: both are accepted, the second fails in the block
     and **still pays Mana**.
7. **The proposed sender works.** `BackToBackSender` put 10 transfers into the mempool in about
   0.6 seconds on the local chain, all landed in one block, the mempool held only their small
   limits (under 0.3 Mana in total), and the next transaction could go right away.

## Design: what an app or wallet should do (works today)

`BackToBackSender` in [`tools/fast-tx-research/src`](../../tools/fast-tx-research/src/back-to-back.js)
does all of this. Apps can copy the idea into any library.

1. **One queue per account.** Send in order; never build two transactions at once for the same
   account.
2. **Mana limit from a dry run** (from [koilib fixes](../../tools/koilib-fixes/), `estimateMana`):
   what the transaction really uses plus 10% and 0.0005 Mana. The dry run uses the chain nonce
   (finding 4). Never use koilib's default limit (all your Mana): with several waiting
   transactions, each would hold everything (finding 5).
3. **Nonce = the larger of** the node's pending nonce + 1 and the last nonce this sender had
   accepted + 1. The mempool learns of a transaction a moment after the node accepts it, so its
   answer can lag.
4. **Up to 10 waiting.** On -206, say so plainly and wait for the next block. Refused means not
   sent, so trying again later is safe.
5. **On -201** (the nonce was already used, for example by another tab), this transaction was
   refused. Count nonces from the node again, and have the user check recent transactions before
   trying again: something else did use that nonce. (One rare case: the dry run is fully signed
   with the whole Mana as its limit and, when nothing is waiting, the same nonce. A dishonest node
   could broadcast that copy. koilib fixes' `estimateMana` has the same exposure; use nodes you trust.)
6. **If the node did not answer** the send (timeout), never resend blindly: the transaction may be
   waiting. Check its id, and count nonces from the node again.
7. **Only independent transactions back to back** (finding 6). "Approve, then swap", or "receive,
   then spend", must wait for the first one's block. A spend that an earlier waiting one breaks
   will fail in the block and still cost Mana; the app must avoid it, the node will not catch it.
8. **Wallet prompts.** The dry run needs a signature, so a browser wallet asks twice per
   transaction. Apps that send many of the same kind can estimate once and pass `rcLimit`.

## Proposed node changes (for later, not posted)

Drafts in [docs/upstream/koinos-node-proposal.md](../upstream/koinos-node-proposal.md). Carl decides
if and when to post them.

1. **Release held Mana when the transaction is in a block** (koinos-mempool). Today the hold lasts
   until the block is final, on top of the Mana already used (finding 5). From reading the code, the
   likely cause is that the mempool keeps a working copy of its state for every block that is not
   final yet, still showing the transaction as waiting, and `check_pending_account_resources`
   and `get_reserved_account_rc` look at all of those copies, including old ones. This needs the
   Koinos developers' view: the long hold may be on purpose, for when a block is dropped in a fork.
2. **Let a dry run see the waiting transactions' nonce** (koinos-chain). In `submit_transaction`,
   the pending nonce is only fetched when `broadcast` is true (finding 4). Fetching it for dry
   runs too would let a wallet estimate the Mana of its 2nd to 10th transaction with the real nonce.
3. **koilib**: `getNextNonce` could ask `mempool.get_pending_nonce` and fall back to the chain
   nonce. Small and safe; it fits with the koilib proposal already drafted
   ([koilib-proposal.md](../upstream/koilib-proposal.md)).

Not proposed: checking each new transaction against the waiting ones (finding 6). It would make the
mempool much more complex and slower, and apps can avoid the problem by not pipelining dependent
transactions.

## Limits of this research

- The local chain has one block maker and no forks. How the mainnet block producers order 10
  waiting transactions from one account was not measured (it is read only here).
- The proposed node changes were not built and run: the node is C++ and a full build is large.
  They are written as questions for the Koinos developers, with the measurements to back them.
