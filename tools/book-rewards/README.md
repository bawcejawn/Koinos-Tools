# Book reward tokens (BUN, FLOUR)

The picture book's coins. A **reward token** is a KCS-4 token whose coins are made in one way only: a wallet
claims one of the token's airdrops. Carl's rules (2026-12-06):

- No fixed supply. Coins exist only once readers claim them.
- Each wallet claims each airdrop **once**. The wallet itself signs; no other contract can claim for it.
- The airdrops are fixed forever at set up: an id, coins per claim, optionally "must already hold N" and
  "at most N wallets". BUN: `welcome` 100, `holders` 50 (needs 1 BUN), and the chapter bonuses `bonus-first-coins` 10, `bonus-safe` 10,
  `bonus-friends` 10, `bonus-your-coin` 20, `bonus-night` 30. FLOUR: `market` 20, `bonus-market` 2. A test keeps them
  equal to the book's airdrops (`site/book/ledger.js`).
- No owner, no mint, nobody can freeze or move anyone's coins. The code is locked forever (sealed: after
  set up the token's own address can do nothing, not even pay for a transaction).

| File | What |
| --- | --- |
| `contract/assembly/RewardToken.ts` | The contract (AssemblyScript). `contract/messages.js` is the one source for its messages; `node scripts/contract-codegen.js tools/book-rewards/contract` writes the rest. |
| `contract/test-contracts/` | Test-only attackers (`Preload.ts` writes fake records before set up; `Proxy.ts` calls the token from another contract). Never published. |
| `contract/wasm.sha256` | The published build. `src/rewards.js` refuses any other code. |
| `src/rewards.js` | Set up (`setupRewardToken`), read and prove (`readRewardToken`), claim (`buildClaim`, `hasClaimed`), and `BOOK_TOKENS`. |
| `e2e/book-rewards.e2e.js` | Everything on a real local chain: `npm run test:book-rewards` (needs Docker). |

Setting a token up on mainnet is Carl's job, with Kondor, from a NEW empty account per token (any KOIN left on
that account stays there for good, so send it only what the set-up's Mana needs). The book's mainnet guide has
the click-by-click steps.

## Rules for apps (the book)

- **Pin the addresses.** The book keeps BUN's and FLOUR's addresses in its own code. Before it shows a balance
  or builds a claim, it calls `readRewardToken` once and uses the token only when `knownTemplate`, `sealed` and
  `proven` are all true. A token whose set-up was not one upload + initialize from a new account is never proven,
  even if its info points at a real set-up.
- **Sends, approvals and burns follow the KCS-4 standard (like KOIN).** The wallet's signature, or an allowance it
  gave, lets a contract move its coins. So, like with any token, a reader should only sign transactions they
  checked (the book shows "Check before you sign"). Claims are stricter: only the wallet's own transaction (or
  the contract at that address itself) can claim. A Few Pools pulls coins with an allowance given in the same
  transaction, which works.
  This also means any contract that runs inside a transaction the reader signed can send or approve away their
  BUN (audit AB-025): the book's Kondor step says "sign only for apps you trust". A future token should add the
  caller check `claim` uses to sends, approvals and burns too.
- **Fresh wallets can farm the airdrops** (by design, audit AB-047): each new wallet claims each airdrop once, and
  the book's sponsor pays the Mana. The sponsor's KOIN caps the rate. So BUN and FLOUR have no fixed supply and
  must never be paired with KOIN in a pool.
- **Refused:** sends and burns of 0, sending to yourself, and sending to the token's own address (those coins
  could never move again).
- **The `holders` airdrop** needs 1 BUN, so every reader who claimed `welcome` (100 BUN) and still holds 1 BUN can
  claim it once, on the book page where "send to all holders" happens. That is by design: it shows how
  holder airdrops work. A reader who sent all their BUN away can not claim it.
