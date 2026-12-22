# 2-of-3 multisig wallet

A shared wallet with 3 owners: nothing leaves it unless 2 of them agree. One open contract per wallet,
whose code is locked forever. Page: <https://koinos-tools.pages.dev/multisig/>

## The rules (all in `contract/assembly/Multisig.ts`)

| What | Rule |
| --- | --- |
| Owners | Exactly 3 different wallets, never the multisig itself. Any 2 must agree. |
| Propose | An owner proposes 1 to 5 contract calls (for example a token transfer from the multisig). It counts as their approval. |
| Approve | Another owner approves the EXACT calls: `approve` carries the sha256 of the calls the owner's page showed, and the wallet refuses it if that is not what is stored (audit AB-121: a lying node can't get an approval for calls the owner never saw). |
| Run | With 2 approvals the proposal is ready and anyone may run it (`execute`). The run is a transaction the multisig pays for itself (payer = the multisig), signed only by a throwaway key the page makes for that run, never by an owner: the wallet refuses an owner's signature, a second operation, a Mana limit over 10 KOIN, and pays for a run of the same proposal at most once every 2 minutes (so failing runs can't burn its Mana). If a call fails, nothing happens and the proposal stays ready. |
| Revoke, cancel | An owner can take back their approval while it waits; the proposer can cancel it. |
| Time | A proposal can be approved for 1 minute to 30 days (chosen when proposing); after that it can never run. |
| Swap an owner | Only through an approved proposal that calls the wallet's own `replace_owner`. Approvals from a removed owner stop counting. The wallet may call itself for nothing else. |
| Sealed | After `initialize`, `authorize` allows only the wallet's own calls, and only while one of its proposals runs (audit AB-036), and paying for one run of a ready proposal. The page sets it up only from a NEW account that never sent a transaction. The key of its address can never upload code or move funds. |
| Set-up Mana | Your main wallet pays it (`payerSigner` in `setupMultisig`), so the new account needs no KOIN. After set-up send the multisig some KOIN: its own Mana pays for each run. |
| Owners' own coins | A wallet's signature counts for every contract in a transaction it signs. So a proposal's calls never run in an owner's signed transaction (audit AB-032): only in a run that no owner signs. A contract a proposal calls can reach only the multisig's own coins. A nonce check shows the set-up account never paid for a transaction; it can't prove its key never signed one paid by someone else. |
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
