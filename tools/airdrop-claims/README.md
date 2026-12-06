# Airdrop claims

One shared contract where anyone can set up an airdrop that people claim themselves, and a page where
anyone types an address to see every airdrop waiting for it.

- **Claim page:** https://bawcejawn.github.io/Koinos-Tools/airdrop-claims/
- **Set one up:** the [airdrop page](https://bawcejawn.github.io/Koinos-Tools/airdrop/), step 4, "Let people claim them"
- **Research and choices:** [docs/research/airdrop-claims-sources.md](../../docs/research/airdrop-claims-sources.md)

| Folder | What it is |
|---|---|
| [`contract/`](contract/) | The claims contract in AssemblyScript (MIT). `messages.js` is the one source for its messages and methods; `generate.js` writes `assembly/index.ts`, `assembly/proto.ts`, `airdrop-claims.proto`, `airdrop-claims-abi.json` and `src/abi.js` from it (no protoc). `wasm.sha256` is the published build. |
| [`contract/test-relay/`](contract/test-relay/) | TEST ONLY: a fake token that tries to steal through the claims contract. Built into `build-test/`, uploaded only by the end-to-end test on the local chain. Never use it anywhere else. |
| [`src/claims.js`](src/claims.js) | Builds the operations (create, add, open, claim, cancel, burn, upload), reads airdrops and claims page by page, checks a claims contract is the published, locked build, and says end dates in plain words. |
| [`src/setup.js`](src/setup.js) | Sends the setup transactions one by one from the creator's wallet, with the airdrop tool's protection against locking tokens twice; and a plain sender for claims, cancel and burn. |
| `test/` | Fast tests (`npm test`) |
| `e2e/` | Everything on a real local chain, plus both pages in a browser (`npm run test:airdrop-claims`, needs Docker) |

```sh
npm run build:claims-contract   # pinned compiler, builds contract/build/airdrop-claims.wasm
npm run test:airdrop-claims     # builds, then tests it all on a local chain (needs Docker)
```

## The rules (all in the contract, all tested)

1. **Create.** In ONE transaction the creator sends the total to the contract and calls `create` with the
   number the airdrop must get (`expected_id`). The contract checks its own balance covers this total on
   top of every other airdrop of that token. A wrong number, or tokens that did not arrive, and the whole
   transaction is refused: nothing moves.
2. **List.** `add_recipients`, up to 100 addresses per call, by the creator, before it opens. No address
   twice; the list can not add up to more than the total.
3. **Open.** Only when the list adds up to exactly the total, and the end date (if any) is at least 1 day
   away. After that nothing can change: no new names, no cancel.
4. **Cancel.** Only before it opens, only by the creator: every token goes back to the creator.
5. **Claim.** Anyone can call `claim(id, address)` and pay the Mana; the tokens only ever go to that
   address, once.
6. **End date.** Never (0), or between 1 day and 10 years away. After it, claims stop. The rest never goes
   back to the creator: `burn_expired` (anyone) burns it with the token's own `burn`, and a token without a
   public burn keeps it in this contract for good.
7. **Nobody can take tokens another way.** The contract is uploaded with `authorizes_call_contract`,
   `authorizes_transaction_application` and `authorizes_upload_contract` on, and `authorize()` refuses new
   code, refuses transactions as the contract, and allows a token move only when this contract itself is
   the direct caller. `create` refuses to work otherwise. The pages also check the code fingerprint and
   the three switches from the chain before they use a claims contract.
8. **Only the creator, directly.** `create`, `add_recipients`, `open` and `cancel` need the creator's
   signature AND a direct call (from the transaction, or from the creator's own contract). A wallet's
   signature covers every contract in its transaction, so without this a dApp the creator signs for could
   add itself to their unfinished list.
9. **No allowance from before the seal.** An allowance the contract address's key gave before the upload
   survives sealing and would let the spender take tokens. The pages read the address's history up to the
   sealing upload and refuse a claims contract with any such allowance, and refuse a claim airdrop of a
   token that can't list its allowances (send to everyone instead).

**Things to know**

- Anyone can take the next airdrop number first (for example with a `create` for a fake token), so an
  honest first transaction is refused with "another airdrop took this number first". Only that
  transaction's Mana is lost: no tokens move, and the page plans again with the next number.

- Tokens sent to the contract WITHOUT `create` (by mistake) are owed to nobody, and the next `create` of
  that token can use them. The airdrop page always sends and creates in one transaction.
- If a token's own owner can replace the token's code, that owner could change the token itself; the
  claims contract can not prevent that. The claim page shows the token's upgrade warning.
- A claim runs the token's code in a transaction the claimer signs, so the claim page only claims tokens
  that pass the airdrop tool's checks.
- `get_claims` looks at no more than 50 entries per call (and returns at most 50) (drafts and cancelled airdrops count but are
  not returned) and gives `next_after_id` to read on, so junk airdrops can not make the search fail.
- Measured Mana (local chain): about 72,300 rc per address stored, against about 1,315,600 per direct
  transfer.

## Uploading it on mainnet (Carl, once)

Not done yet. `CLAIMS_CONTRACTS.mainnet` in `src/claims.js` is empty, so both pages say claim airdrops are
not live on mainnet. The upload uses `deployOperation()` (all three switches on) from a new, empty Kondor
account that has never been used for anything else (never approve anything with it); an upload button on the claim page will follow once the token launch page's Kondor upload flow
is merged, and its steps will be written here click by click. After the upload, its address goes into
`CLAIMS_CONTRACTS.mainnet` in a pull request.
