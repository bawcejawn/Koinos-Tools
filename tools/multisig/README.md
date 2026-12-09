# 2-of-3 multisig wallet

A shared wallet with 3 owners: nothing leaves it unless 2 of them agree. One open contract per wallet,
whose code is locked forever. Page: <https://bawcejawn.github.io/Koinos-Tools/multisig/>

## The rules (all in `contract/assembly/Multisig.ts`)

| What | Rule |
| --- | --- |
| Owners | Exactly 3 different wallets, never the multisig itself. Any 2 must agree. |
| Propose | An owner proposes 1 to 5 contract calls (for example a token transfer from the multisig). It counts as their approval. |
| Approve | Another owner approves; the second approval runs the calls at once, in that transaction, paid with that owner's Mana. If a call fails, nothing happens and the proposal keeps waiting. |
| Revoke, cancel | An owner can take back their approval while it waits; the proposer can cancel it. |
| Time | A proposal can be approved for 1 minute to 30 days (chosen when proposing); after that it can never run. |
| Swap an owner | Only through an approved proposal that calls the wallet's own `replace_owner`. Approvals from a removed owner stop counting. The wallet may call itself for nothing else. |
| Sealed | After `initialize`, `authorize` allows only the wallet's own calls, and only while one of its proposals runs (audit AB-036). The page sets it up only from a NEW account that never sent a transaction. The key of its address can never upload code or move funds. |
| Owners' own coins | The calls run inside the approving owner's own signed transaction, and a wallet's signature counts for every contract in it. So a token call (`transfer`, `approve`, `burn`, `transfer_from`, `set_approval_for_all`) must name the multisig itself as `from`/`owner`, written once (the contract reads every field, so a second hidden `from` is refused), and any other call may not name an owner's address bytes (audit AB-032). A contract the page doesn't know could still move the approver's coins on its own, even through a call that looks like a token send: before an approval runs any call that is not the multisig itself or a known token (on mainnet, one on the verified token list), the page says DANGER in red. A nonce check shows the set-up account never paid for a transaction; it can't prove its key never signed one paid by someone else. |
| No call-backs | While a proposal runs, every other method refuses (the busy lock lasts one transaction), so a called contract can not call back in. A proposal is marked done only after all its calls worked; a failed call reverts the whole transaction (audit AB-029). |
| Trust | A copy is trusted only with proof of a clean start: `initialize` refuses an address holding data from earlier code and saves its own transaction; pages check that transaction on chain. |

## Files

- `contract/messages.js`: the one source of messages and methods. `node scripts/contract-codegen.js tools/multisig/contract`
  writes `assembly/index.ts`, `assembly/proto.ts`, `multisig.proto`, `multisig-abi.json` and `src/abi.js`
  (a test checks they are up to date).
- `contract/wasm.sha256`: fingerprint of the build. `npm run build:multisig-contract` must reproduce it.
- `contract/test-contracts/`: TEST ONLY attacker contracts for the end-to-end test (never published).
- `src/multisig.js`: set up, read, explain proposals, and build and send every action (browser and Node.js;
  signs only in the wallet).
- `test/`: fast tests (`npm test`). `e2e/`: the real thing on a local chain (`npm run test:multisig`, needs Docker).

## Changing the contract

1. Edit `contract/messages.js` and/or `contract/assembly/Multisig.ts`; run the generator.
2. `npm run build:multisig-contract`, then put the new SHA-256 in `contract/wasm.sha256` and add it to
   `TEMPLATE_CODE` in `src/multisig.js` (keep the old ones once anything is set up on mainnet).
3. `npm test` and `npm run test:multisig`; an independent review before merge.
