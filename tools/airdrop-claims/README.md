# Airdrop claims

One shared contract where anyone can set up an airdrop that people claim themselves, and a page where
anyone types an address to see every airdrop waiting for it.

- **Claim page:** https://koinos-tools.pages.dev/airdrop-claims/
- **Set one up:** the [airdrop page](https://koinos-tools.pages.dev/airdrop/), step 4, "Let people claim them"
  (a list), or the claim page's step 2, "Start a first-come airdrop" (no list; each claim gets less)
- **Research and choices:** [docs/research/airdrop-claims-sources.md](../../docs/research/airdrop-claims-sources.md)

| Folder | What it is |
|---|---|
| [`contract/`](contract/) | The claims contract in AssemblyScript (MIT). `messages.js` is the one source for its messages and methods; `node scripts/contract-codegen.js tools/airdrop-claims/contract` writes `assembly/index.ts`, `assembly/proto.ts`, `assembly/Upgrade.ts`, `airdrop-claims.proto`, `airdrop-claims-abi.json` and `src/abi.js` from it (no protoc). `wasm.sha256` is the published build. |
| [`contract/test-relay/`](contract/test-relay/) | TEST ONLY: a fake token that tries to steal through the claims contract. Built into `build-test/`, uploaded only by the end-to-end test on the local chain. Never use it anywhere else. |
| [`src/claims.js`](src/claims.js) | Builds the operations (create, add, open, claim, cancel, burn, upload), reads airdrops and claims page by page, checks a claims contract is the published, locked build, and says end dates in plain words. |
| [`src/setup.js`](src/setup.js) | Sends the setup transactions one by one from the creator's wallet, with the airdrop tool's protection against locking tokens twice; and a plain sender for claims, cancel and burn. |
| [`src/deploy.js`](src/deploy.js) | The one-time upload of the claims contract from a NEW, empty account (only the published build, all three switches on, a used account refused), and `uploadCost()`: the KOIN that upload needs from the chain's live Mana prices. |
| `test/` | Fast tests (`npm test`) |
| `e2e/` | Everything on a real local chain, plus both pages in a browser (`npm run test:airdrop-claims`, needs Docker) |

```sh
npm run build:claims-contract   # pinned compiler, builds contract/build/airdrop-claims.wasm
npm run test:airdrop-claims     # builds, then tests it all on a local chain (needs Docker)
```

## The rules (all in the contract, all tested)

1. **Create.** The creator calls `create` with the total and the number the airdrop must get (`expected_id`);
   `create` pulls the total from the creator itself (the page adds an approve first for tokens with allowances)
   and checks its own balance went up by exactly the total. Only what arrives in `create` counts, so tokens that
   were already in the contract (the upload's spare KOIN, a mis-send) can never be booked as an airdrop (audit
   AB-012). A wrong number, or tokens that did not fully arrive, and the whole transaction is refused: nothing moves.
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

10. **First-come airdrops (build 2, no list).** `create` with `mode` 1 or 2, then `open`, in the same
    transaction as the send. Any wallet may then claim once.
    - Mode 1, *shrinking*: `max_claims` claims (2 to 100,000); the first gets `first_amount`, every next claim
      gets the same or a little less (a straight line rounded to whole units), the last the least, and all of
      them add up to exactly the total. `first_amount` must be at least total / claims, and small enough that
      the last claim still gets at least 1 unit. Claim k gets `a - ceil(k*P/Q)` (+1 for claims 1..R), with
      `P = 2*(n*a - total)`, `Q = n*(n-1)` and R the units left over; `src/claims.js` does the same math, and
      the end-to-end test checks the chain pays exactly what the page shows.
    - Mode 2, *a share of what is left*: each claim gets `rate_ppm` millionths of what is left (10 = 0.001%,
      up to 10%), so it shrinks and never runs out by itself; `max_claims` (0 = no limit) or the end date
      stops it.
    - Anti-bot (these slow bots down; nothing on chain can tell one person from many wallets): one claim per
      wallet per airdrop; the claiming wallet must sign, call directly (no contract can claim) and pay for the
      transaction, so one transaction claims for one wallet only. Nobody can claim in the transaction that
      opens it. (A creator could still claim with other wallets right after it, like any fast bot: the page
      says so.) Optional `eligible_token` + `min_holding`: only wallets holding at least that much
      of a token claim. The balance is read at claim time, so people could pass the token from wallet to wallet
      between transactions; a minimum that costs something to hold helps.
    - `min_amount` in `claim`: the page sends the amount it showed, so if someone claims first the chain refuses
      instead of paying less than the person accepted.
    - No end date: if not every claim is taken, the rest stays locked for good. The page defaults to an end
      date 30 days away and warns when there is none.
    - Once no claim is left (all claims made, or a share would be 0), `burn_expired` burns what is left, as
      after an end date. Nothing ever goes back to the creator once it is open. Any airdrop, first-come included, can be cancelled
      while it is still a draft (the page creates and opens a first-come airdrop in one transaction).
    - `get_claim` for an address that has not claimed shows what the next claim gets.

**Builds.** Build 3 (`koinos-tools-airdrop-claims/3`, the current `wasm.sha256`): `create` pulls the tokens itself
and every payout and burn is measured (audit 2026-12-08, AB-012 and AB-013). Build 2 (`e6ca7a49…`, first-come
airdrops), build 1 (`cd206f85…`, lists only) and the early build `60e2eea0…` are still named by `buildOf()` in
`src/claims.js`, but refused: they counted tokens already in the contract as a new airdrop's deposit. None of them
is on mainnet.

**Things to know**

- Tokens sent to the contract WITHOUT `create` (by mistake) are owed to nobody and stay there for good: `create`
  counts only what it pulls itself.
- Every payout (claim, cancel) and every burn checks the contract's balance went down by exactly that amount, so a
  token that also takes a fee or tax from the sender can never pay one airdrop out of another's tokens (audit
  AB-013). Such a token is refused at its first payout; other tokens' airdrops are untouched.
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
not live on mainnet. The upload uses `deployClaims()` from a NEW, empty Kondor account: its address becomes the
claims contract, all three switches are on, and the KOIN on it pays the upload's Mana. What is left stays
there: build 3 counts only tokens `create` itself takes, so nobody can book the spare KOIN as an airdrop (audit AB-012;
builds 1 and 2 let anyone take it with `create` on KOIN plus `cancel`).
So the page reads the chain's prices and asks for just enough (`uploadCost()`: code bytes times the disk price, the
whole transaction times the network price, a little compute, 2% spare; at Dec 8 2026 prices about 56.8 KOIN).

Steps (Windows, Chrome with Kondor):

1. In Kondor, click your account name at the top, then **Create new account**. Name it "Claims contract". Copy its
   address. Never use this account for anything else, and never approve anything with it.
2. Open https://koinos-tools.pages.dev/airdrop-claims/, pick **Koinos mainnet** as the network, and open **Set up the claims contract (once per network)** (near
   the bottom). Read the KOIN amount on the ⚡ Mana line.
3. In Kondor, from your main account, send exactly that many KOIN to the new account. Wait one minute.
4. On the page, press **Connect Kondor**, share the new account, and pick it in the list.
5. Tick "I understand this account can never be used for anything else", then press the **Set up the claims contract** button.
6. Kondor opens twice: first a free test run (nothing is sent), then the real upload. Approve both.
7. When the page says "Done: the claims contract is at …", copy that address and send it to Claude. It goes into
   `CLAIMS_CONTRACTS.mainnet` in a pull request, and claim airdrops go live.

If Kondor says there is not enough Mana, send 1 more KOIN and press the button again: a refused try costs nothing.
