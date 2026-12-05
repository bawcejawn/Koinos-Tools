# Faster back-to-back transactions (research)

Roadmap item 18. Can one Koinos account send its next transaction before the last one is in a
block? **Yes: up to 10 at once, since koinos chain v1.4 and mempool v1.5 (February 2025).** Most apps
don't, because koilib takes the nonce from the last block.

- **Page:** https://bawcejawn.github.io/Koinos-Tools/fast-tx-research/
- **Findings and design:** [docs/research/fast-back-to-back-transactions.md](../../docs/research/fast-back-to-back-transactions.md)
- **Proposals for the node (drafts, not posted):** [docs/upstream/koinos-node-proposal.md](../../docs/upstream/koinos-node-proposal.md)
- **Code:** [`src/back-to-back.js`](src/back-to-back.js), built on [koilib fixes](../koilib-fixes/).

## What is here

| Export | What it does |
|---|---|
| `BackToBackSender({ provider, signer, marginPercent?, extraRc? })` | `send(build, { rcLimit? })` builds a koilib `Transaction` with `build(tx)`, sizes its Mana limit from a dry run (or uses `rcLimit`), gives it the next pending nonce, signs and sends it. Resolves once the node has accepted it into the mempool: `{ transaction, receipt, nonce, rcLimit, reverted }`. `reverted: true` means it already fails against the last block: it waits in the mempool and will most likely fail in the block too, still paying Mana. Calls are queued. One sender per account. Use koilib fixes' `TimeoutProvider`: with a plain `Provider` a silent node holds the queue. |
| `getNonces(provider, account)` | `{ chain, pending, next }` (BigInt): the nonce in chain state, the highest waiting one (or `null`), and the one to use next. |
| `encodeNonce(n)`, `decodeNonce(s)` | A nonce as koilib sends it (`value_type.uint64_value`, base64url). |
| `errorCode(error)` | The node's code from a koilib error, or `null`. |
| `BackToBackError` | `kind` is `pending_limit` (10 already waiting, code -206) or `nonce_changed` (the nonce was already used, code -201). The node refused this transaction in both cases; after `nonce_changed`, check recent transactions before trying again. |
| `PENDING_LIMIT`, `CODES`, `MESSAGES` | 10; the node codes; the plain-word messages. |

Also thrown: `ManaError` and `SubmitUnknownError` from koilib fixes. A `SubmitUnknownError` means
the node did not confirm the send (no answer, a network failure, or koilib's `rpc_error` receipt):
the transaction may be waiting, so it is never resent.
A refused transaction that depends on a waiting one gets `error.pendingHint`, a plain sentence.

## Rules the sender follows

1. One queue per account; never two transactions built at once.
2. Mana limit from a dry run with the **chain** nonce (the node checks dry runs against it), plus 10%
   and 0.0005 Mana.
3. Real send with the larger of the mempool's pending nonce + 1 and its own last nonce + 1 (the
   mempool can lag a moment behind the node).
4. Only send transactions that do not depend on each other. The node checks each one against the
   last block, not against the waiting ones.

It never sees a private key: signing happens in the koilib signer or wallet you pass in. What the
signer gives back must be exactly what was built (id, whole header, operations), or nothing is sent. With a
browser wallet each send asks twice (dry run and real), unless you pass `rcLimit`.

## Install

Same package as the koilib fixes. Pin a commit of `main` that includes this folder:
`npm install github:bawcejawn/Koinos-Tools#<commit>`, then
`import { BackToBackSender } from 'koinos-tools/tools/fast-tx-research/src/index.js'`.

## Tests

- `npm test` runs [`test/`](test/): the sender against a fake node that behaves like the measured one.
- `npm run test:fast-tx` (needs Docker) runs [`e2e/fast-tx.e2e.js`](e2e/fast-tx.e2e.js) on a fresh
  local chain (port 8380, project `koinos-tools-fast-tx-test`): today's behaviour (nonce clash, the
  10 limit, dry-run nonce, Mana held for 60 blocks, transactions checked against the last block) and
  the sender putting 10 transfers into one block. It pauses automatic blocks while it fills the
  mempool (`chain.pauseBlocks()` in the local chain kit). CI runs it on Linux.
