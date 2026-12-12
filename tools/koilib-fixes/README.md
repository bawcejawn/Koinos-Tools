# koilib fixes

Small, tested add-ons for [koilib](https://github.com/joticajulian/koilib) v10.0.0, the main
JavaScript library for Koinos:

1. **A time limit on node calls** (`TimeoutProvider`), with failover that never sends a
   transaction twice.
2. **Mana limits sized from a dry run** (`estimateMana`, `sendWithManaEstimate`), so one
   transaction no longer blocks the next one for 3 minutes (error code 104).
3. **Plain-word error messages** (`explainError`) for the Mana, nonce and node errors people meet.

Everything here is tested on the [local test chain kit](../local-chain/). Nothing here asks for,
stores or sees a private key: signing stays in the koilib `Signer` or wallet you pass in.

These are written to be offered to koilib itself. The draft proposal is in
[`docs/upstream/koilib-proposal.md`](../../docs/upstream/koilib-proposal.md).

## What koilib does today, and what goes wrong

Checked in koilib v10.0.0 (`src/Provider.ts`, `src/Transaction.ts`) and its git history:

| koilib v10.0.0 | What goes wrong | Fix here |
|---|---|---|
| `Provider.call` uses `fetch` with no time limit. | A node that accepts the connection but never answers makes the app wait forever. | Every call gets a time limit: 10 s for reads, 20 s for big history reads, 30 s for a submit. |
| Any error, even the chain refusing a transaction, is treated as "node down": later calls move to the next node. The default `onError` then gives up at once; a custom one retries on the next node. | A contract's own error moves all later calls to another node; with a retrying `onError`, a failed submit can be sent again to a second node. | Only real node failures (timeout, network, HTTP error, an answer that is not JSON-RPC) fail over. Chain errors come straight back, in koilib's exact format. A submit is never sent twice: a `SubmitUnknownError` carries the transaction id to check. After a failover it returns to the first node a minute later. |
| With no `rcLimit`, a transaction's Mana limit is **all** the payer's Mana (`getAccountRc`). | The mempool holds a transaction's whole limit until its block is final, 60 blocks (about 3 minutes) later. Every transaction in that time fails with `insufficient pending account resources` (code 104). | `estimateMana` runs the transaction with `broadcast: false` (the node runs it but does not keep or share it), reads the Mana it used, and sets the limit to that plus 10% plus 0.0005 Mana. |
| koilib's README shows the dry-run idea by hand (`tx.send({ broadcast: false })`, then `adjustRcLimit`). koilib 7 had it built in (`rcOptions` in `Signer`), removed in 8.0.0 (commit `b67af5e`). | Every app has to repeat it, and none of them check Mana the mempool already holds. | `getMana` reads `mempool.get_reserved_account_rc`, so the estimate knows what is free *now*, and says "wait" instead of sending something that will fail. |

## What we measured on the local chain

koinos `chain` v1.5.2, `mempool` v1.5.0, a token transfer (measured with the kit's first test token,
from local-koinos; the kit now uses the Koinos Box KCS-4 token, whose calls cost a little more):

- Dry run: 355,062 rc. Real transaction: 355,050 rc. The limit we set: 440,569 rc (0.0044 Mana),
  instead of the account's whole 100 Mana.
- With koilib's default limit, the second transfer right after the first fails with code 104, and
  the Mana stays held for 60 blocks even though the first transfer is already in a block.
- With estimated limits, three transfers in a row all go through, and the mempool holds only the
  three small limits.
- A dry run is not held by the mempool, does not use up the nonce, and works even while Mana is held.
- The same transfer used 352,385 rc, then 354,354 rc a few blocks later (+0.6%): Mana use moves a
  little as the chain changes, which is what the 10% margin is for.

## Use it

In your own project (Node.js 22 or newer), install this repo at an exact tested commit:

```sh
npm install gitlab:bawcejawn-group/koinos-tools#a8c0cd1d97c37cb5d9491f6906a325602944b35c
```

Then:

```js
import { Transaction, Contract, utils } from 'koilib';
import { TimeoutProvider, sendWithManaEstimate, explainError, getMana, formatMana } from 'koinos-tools/tools/koilib-fixes/src/index.js';

const provider = new TimeoutProvider(['https://node-one.example', 'https://node-two.example']);

// signer: a koilib Signer or a wallet's signer (for example Kondor). This code never sees the key.
const tx = new Transaction({ signer, provider });
await tx.pushOperation(token.functions.transfer, { from, to, value });
try {
  const { receipt, estimate } = await sendWithManaEstimate(tx); // signs twice: dry run, then for real
  console.log(`Mana limit ${formatMana(estimate.rcLimit)}, used ${formatMana(receipt.rc_used)}`);
  await tx.wait();
} catch (error) {
  const plain = explainError(error) ?? error.explained;
  console.log(plain ? plain.message : error.message); // show as text, never as HTML
}

const { mana, reserved, available } = await getMana(provider, address); // BigInt rc
```

### API

| Name | What it does |
|---|---|
| `new TimeoutProvider(nodes, { readMs, slowMs, submitMs, returnToFirstMs })` | A koilib `Provider` with time limits and safe failover. Each call tries each node at most once. `onError(error, node, nextNode)` returning `true` stops early, as in koilib. |
| `NodeError` | A node failed. `kind` is `timeout`, `network`, `http` or `not-json-rpc`; `failures` lists each node when all failed. |
| `SubmitUnknownError` | A submit was not confirmed. `txId` is the transaction to look for before trying again. |
| `getMana(provider, address)` | `{ mana, reserved, available }` in rc (BigInt). |
| `estimateMana(tx, { marginPercent = 10, extraRc = 50000n })` | Dry run, then sets `tx`'s limit. Leaves `tx` unsigned. Returns `{ rcUsed, rcLimit, mana, reserved, available, tight }` (`tight`: the limit was cut to the free Mana). Throws `ManaError` (`out_of_mana`, `mana_reserved`) when less than `rcUsed + extraRc` is free, or the node's error with `.explained` (for example a revert). Refuses a transaction that is already signed. |
| `sendWithManaEstimate(tx, options)` | `estimateMana`, then sign and broadcast. Returns `{ receipt, estimate }`. |
| `suggestRcLimit(rcUsed, options)` | The limit for a given use: `rcUsed` + 10% (rounded up) + 50,000 rc. |
| `formatMana(rc)` | `352385n` → `"0.00352385"`. Mana has 8 decimals, like KOIN. |
| `explainError(error, { messages })` | `{ kind, message }` in plain words, or `null`. Replace any text through `messages`. |

### Things to know

- **Two signatures.** The dry run must be signed, so a browser wallet shows two approval windows.
  The dry-run copy goes straight to the node with `broadcast: false` (never through a wallet's own
  send path), and its signature is removed right after, so the full-limit copy can never be sent.
- **Never a tiny limit.** If the dry run gives no Mana figure (for example the node timed out),
  it stops with an error instead of guessing. It always leaves at least `extraRc` of room.
- **One signer.** `estimateMana` signs with `tx.signer` only. For transactions with several
  signers, do the dry run yourself (`tx.send({ broadcast: false })`) and use `suggestRcLimit`.
- **Show messages as text.** A revert reason comes from the contract. Put it in a page with
  `textContent`, never `innerHTML`.
- **Units.** All Mana values are rc: 100,000,000 rc = 1 Mana, the same scale as KOIN satoshi.
- **Browsers.** The code is plain ES modules that import `koilib`; use it with a bundler, or in
  Node.js 22 or newer.

## Tests

```sh
npm test                    # fast tests, no chain needed (fake nodes and a local hanging server)
npm run test:koilib-fixes   # end to end on a real local chain (needs Docker)
```

The end-to-end test shows the code 104 problem with plain koilib, then the fix, a revert caught by
the dry run with nothing sent, an account with too little Mana, failover from a node that never
answers, and a submit that is not resent.

## Credits

- [koilib](https://github.com/joticajulian/koilib) (MIT) by Julián González. `TimeoutProvider`
  extends its `Provider`, and copies its JSON-RPC error format exactly.
- The time-limit and failover rules, and the idea of plain-word Mana messages, come from
  [A Few Pools](https://github.com/bawcejawn/A-Few-Pools) `js/rpc-failover.js` and
  `js/mana-msg.js` at commit `b6b59d7b`, rewritten here. Carl, the copyright holder of A Few
  Pools, released those parts under the MIT license for this repo. The rest of A Few Pools keeps
  its own license.
