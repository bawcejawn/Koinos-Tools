# Proposals for the Koinos node: faster back-to-back transactions

Draft, 2026-12-05. For Carl to post himself, if and when he wants: **nothing here has been posted**.

These come from research item 18 ([fast-back-to-back-transactions.md](../research/fast-back-to-back-transactions.md)).
Apps can already send up to 10 transactions per account before a block (see that note and
[`tools/fast-tx-research`](../../tools/fast-tx-research/)). The two changes below would remove the
last two rough edges. Both are small, both are questions first: the Koinos developers know why the
code is the way it is.

The node repos are [koinos/koinos-mempool](https://github.com/koinos/koinos-mempool) and
[koinos/koinos-chain](https://github.com/koinos/koinos-chain) (MIT). Source read at mempool
`2aa415f` (v1.5.0 plus a build bump) and chain `0ae99ec` (v1.5.2). The changes were **not** built
or run here: the node is C++ and a full build is large. The measurements are real, from
`npm run test:fast-tx` on a local chain with the official v1.5.2 / v1.5.0 images.

## 1. koinos-mempool: held Mana lasts 60 blocks after the transaction is in a block

Title: `Reserved RC stays held until irreversibility, after the transaction is already included`

```markdown
Hi, a question about reserved account RC in the mempool (v1.5.0, with chain v1.5.2).

**What we see:** an account sends three transactions with rc_limit 5,000,000 each.
`get_reserved_account_rc` shows 15,000,000 while they wait. They go into the next block, and the
RC they really used is taken from the account. But `get_reserved_account_rc` still shows
15,000,000 for 59 more blocks, and new transactions are checked against it
(`insufficient pending account resources`). It drops to 0 once that block is irreversible.
So for about 3 minutes an account has less RC to spend than it really has, by the full limits of
transactions that are already on chain. Reproduced on a local chain with an automated test:
https://gitlab.com/bawcejawn-group/koinos-tools/-/blob/main/tools/fast-tx-research/e2e/fast-tx.e2e.js

**What we think happens (from reading the code, please correct us):** `handle_block` makes a new
writable node per block and removes the block's transactions only there. The writable nodes of
earlier blocks still list them as pending until `handle_irreversibility` commits them.
`check_pending_account_resources` checks every node that is not finalized, and
`get_reserved_account_rc` takes the highest value over all nodes, so the old nodes keep the RC
held. They are compared with today's `max_payer_rc` from chain head, which already has the used
RC taken off.

**Question / proposal:** is the long hold on purpose (for example in case the block is dropped in a
fork)? If not, would you take a change that checks only the writable nodes of the fork heads (as
`prune` does with `get_fork_heads`), or compares each node with that node's own `max_payer_rc`?
Happy to help test it on a local chain.
(Prepared with help from Claude, an AI assistant; I have read it and stand behind it.)
```

## 2. koinos-chain: a dry run can't use the pending nonce

Title: `submit_transaction with broadcast=false ignores the mempool pending nonce`

```markdown
Hi, a small one in `controller_impl::submit_transaction` (v1.5.2).

The pending nonce from the mempool (`get_pending_nonce`, used through `set_mempool_nonce`) is only
fetched inside `if( request.broadcast() && _client )`. So a dry run (`broadcast: false`) of an
account's second waiting transaction, with nonce = pending + 1, fails with `invalid nonce`
(-201); it only passes with the chain nonce + 1. Wallets use the dry run to size rc_limit, so for
the 2nd to 10th waiting transaction they have to dry-run with a different nonce than they send.

**Proposal:** fetch the pending nonce (and only that, not the RC check or the pending count) for
dry runs too, so a dry run accepts the same nonce the real send will use. Would you take that?
Test that shows it: https://gitlab.com/bawcejawn-group/koinos-tools/-/blob/main/tools/fast-tx-research/e2e/fast-tx.e2e.js
(Prepared with help from Claude, an AI assistant; I have read it and stand behind it.)
```

## 3. koilib: use the pending nonce

Not a node change. `Provider.getNextNonce` in koilib 10 reads `chain.get_account_nonce`, so a
second transaction sent before the next block reuses the nonce and is refused. It could ask
`mempool.get_pending_nonce` first and fall back to the chain nonce when the node has no answer.
Best offered after the first koilib issue ([koilib-proposal.md](koilib-proposal.md)) has an answer,
in the same thread.

## Steps for Carl (Windows, in the browser), only when you decide to post

1. Open https://github.com/koinos/koinos-mempool/issues (for proposal 1) or
   https://github.com/koinos/koinos-chain/issues (for proposal 2) and sign in to GitHub.
2. In the search box, type `reserved` (or `pending nonce`) and press **Enter**. If an issue already
   asks the same thing, stop and send Claude its link.
3. Click **New issue**. Paste the title from above into **Title**.
4. In this document on GitHub, move your mouse over the grey box and click the copy icon at its
   top-right. Click in **Description** and press **Ctrl+V**.
5. Click **Preview**, check it, then click **Create**. Send Claude the link.
