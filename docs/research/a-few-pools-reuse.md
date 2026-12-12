# What A Few Pools can give Koinos Tools

Research note, 2026-12-05. Read-only review of Carl's other repo,
[bawcejawn/A-Few-Pools](https://github.com/bawcejawn/A-Few-Pools), at commit
[`6b05493`](https://github.com/bawcejawn/A-Few-Pools/tree/6b05493c59e97ad497ae55f61242a5190949a799).
Nothing was changed there. Every path below is a path in that repo at that commit.

This note maps what is already built there onto the Koinos Tools build list. It skips item 12
(local test chain kit), which has its own thread.

## Read this first: the license

A Few Pools is **not** open source. Its `LICENSE` is "Source-Available, All Rights Reserved": people
may read and audit it, but not copy it or make derived works. Koinos Tools is MIT. So:

- Carl owns the copyright, so only Carl can let code move from there to here.
- **Decided 2026-12-05:** Carl chose "Yes, piece by piece". Code may come over one piece at a time,
  only in the pull request of the tool that needs it, cleaned up as this note says.
- Each such pull request must say which file and commit it came from, and that Carl, as copyright
  holder, releases that part under MIT. Nothing else in A Few Pools changes license.
- Third-party parts keep their own licenses: `vendor/` (koilib, kondor-js, walletconnect: MIT),
  `bot/guard/` and `integration/fixtures/` (Koinos Box contracts by Julián González: MIT). Those
  can be used directly from their original projects, not from A Few Pools.

## What must never come over

These are tied to Carl's own operations, so a public version leaves them out:

- Addresses of Carl's pool contract, bot wallet, block producer, fee wallets and owner wallet
  (`js/pools-config.js`, `js/bottrades.js`, `js/official-tokens.js` "contracts" list,
  `bot/config.example.json`, `bot/test/*`).
- The 0.1% aggregator fee logic in `js/swap.js`, `js/dust.js` and `js/route.js`.
- Bot strategy, thresholds and alerts (`bot/`, `scripts/check-alerts.mjs`), the A Few Pools name,
  look and Terms.
- The bot's key handling (`bot/src/keygen.js`, `keyFile` in the config). Koinos Tools never handles keys.

No keys, seeds or tokens were found in the files read for this note.

## Summary

| Item | Best seed in A Few Pools | How much it helps |
|---|---|---|
| 11 koilib fixes | `js/rpc-failover.js`, `js/mana-msg.js`, mana sizing in `js/swap.js` | High: the timeout half is nearly done |
| 3 Allowance checker | Exact-amount approvals in `js/swap.js`; Koinos Box token fixture | Low: nothing lists allowances yet |
| 1 Source verification | Code hash reading and "build in CI, compare wasm" | Medium: the pieces exist, the tool does not |
| 2 Token list / look-alikes | `js/token-safety.js`, `js/official-tokens.js` | High |
| 14 TWAP price standard | Pool v2 price oracle; `js/koinprice.js` | High for the design, the code is AFP-only |
| 13 Swap/quote standard | `js/loopcore.js`, router in `js/swap.js`, `js/route.js` | Medium: good math, tied to the site |
| 5 Upgrade transparency | Pool upgrade delay and the bot's upgrade watch | High |
| 16 BP/node health board | Stale-node checks, scheduled-snapshot workflows | Medium |
| 18 Back-to-back tx | Code 104 and nonce lessons | Medium: lessons, not a fix |

## Item 11: koilib fixes (timeout, mana estimates)

**Files**
- `js/rpc-failover.js` with `tests/site/rpc-failover.test.js` (10 tests).
- `bot/src/chain.js` (`resilient()` and `head()`).
- `js/mana-msg.js` with `tests/site/mana-msg.test.js` (9 tests).
- `js/wallet.js` (`MANA_BUFFER`, `rc_limit`), `js/swap.js` (`swapMana`, `swapRcMax`),
  `tests/site/swap-mana-limit.test.js`, `tests/site/max-mana.test.js`.

**What is reusable**
- `harden(provider, nodes)` adds what koilib's `Provider` lacks: a time limit per call (8 s reads,
  20 s for big history reads, 30 s for a submit), failover only when the node fails (timeout,
  network, HTTP or non-JSON-RPC answer) and never when the chain itself refuses, a return to the
  first node after a minute, and a submit that is never sent twice. This is almost exactly the
  "timeout" half of item 11.
- `head()` treats a node whose head block is more than 90 s old as failed, even though it answers.
- `mana-msg.js` turns node errors into plain words: "insufficient pending account resources"
  (code 104, mana still reserved by a pending transaction), nonce errors, "insufficient mana for
  transfer" (KOIN locked as mana) and generic out-of-mana.
- Mana lessons from mainnet receipts: a 2-operation swap used about 2 to 3 KOIN of mana and 6 to 8
  operations about 6 to 8 KOIN; a fixed 5 KOIN `rc_limit` made split swaps fail. Spendable KOIN is
  the KOIN balance minus mana in use, minus a buffer.

**Quality and security notes**
- `harden()` replaces `provider.call` on an existing object. An upstream koilib change should be a
  constructor option instead, with the same tests.
- The mana model in `swap.js` is a straight line fitted to a few mainnet receipts
  (1.5 + 1.8 per approve-and-swap pair, times 2, kept between 8 and 30 KOIN). It is a guess, not an
  estimate.

**Cleanup for a public version**
- Drop the browser global name, the site's wording ("Nothing was traded", "the Max button") and the
  Spanish hook; make messages a table callers can replace.
- Replace the fixed mana numbers with figures measured per operation type on the local test chain,
  and keep them in one data file with the date and chain they came from.
- Offer the timeout as a koilib pull request once it is tested here.

## Item 3: Allowance checker and revoke

**Files**
- `js/swap.js` (around the `approve` operations): each swap approves exactly the amount that hop
  takes, so no allowance is left behind.
- `bot/src/chain.js` `allowance(token, owner, spender)`: reads one allowance.
- `integration/fixtures/kcs4-token-abi.json`: a KCS-4 token ABI (Koinos Box, MIT) with
  `get_allowances`, `approve` and `allowance`.
- `integration/guard.js` and `bot/guard/`: the Koinos Box "guard" contract, which grants an allowance
  for one transaction only.

**What is reusable**
- The exact-amount approve pattern, as advice on the tool page ("approve only what you trade").
- The KCS-4 test token for the local chain, taken from Koinos Box itself, so the checker can be
  tested end to end.
- A Few Pools found that the local chain's KOIN contract has no `approve`; the test chain thread
  found the same for its test token. The checker must handle tokens that do not support allowances.

**Quality and security notes**
- Nothing in A Few Pools lists all allowances a wallet has given. The checker is new work.
- Revoking means building and signing a transaction (`approve` with value 0), so it needs the
  independent review and must sign only in the user's wallet (Kondor or WalletConnect).

**Cleanup for a public version**
- Write the checker fresh: for each token, call `get_allowances` (paged), show spender and amount
  escaped, and offer a revoke that the wallet signs.

## Item 1: Contract source verification

**Files**
- `bot/src/chain.js` `codeHash()` and `contracts/pool/deploy.js` (compares "Live code sha256" with
  "Local build sha256").
- `tests/site/contract-hash-format.test.js`: the chain gives a code hash as `0x1220<sha256>` text
  (system call) or as base64 (RPC services); both must be read.
- `.github/workflows/ci.yml`: rebuilds each contract and runs `git diff --exit-code` on the
  committed wasm.
- `js/prepared-upload.js` with `tests/site/prepared-upload.test.js`: checks an upload transaction's
  code fingerprint before the wallet signs it.

**What is reusable**
- How to read and normalize a code hash (strip `0x` and the `1220` multihash prefix), with real test
  vectors.
- The idea that a "verified" badge means: a public commit, pinned compiler versions, a CI build, and
  a wasm sha256 equal to the hash on chain.

**Quality and security notes**
- In A Few Pools only the votes contract fails CI when the rebuilt wasm differs; the pool and baskets
  contracts only warn. So their builds are not proven reproducible. A verification tool must treat
  "built but different" as not verified.

**Cleanup for a public version**
- Write a generic, documented build recipe (exact AssemblyScript and SDK versions from the lockfile,
  Node version, command) and a verifier that anyone can run on Windows or in GitHub Actions.

## Item 2: Verified token list and look-alikes

**Files**
- `js/token-safety.js` with `tests/site/token-safety.test.js`, `tests/site/token-block.test.js` and
  `tests/site/token-known-code.test.js`.
- `js/official-tokens.js`, `js/tokens-page.js` and `tokens.html`.

**What is reusable**
- `look()`: reads a symbol the way people do: Unicode NFKC, case, spaces and punctuation ignored,
  Cyrillic and Greek letters that look Latin mapped to Latin, `0`/`O` and `1`/`l`/`I` made equal.
  `blockReason()` flags an unlisted token whose symbol reads like a listed one.
- A safety card: not on a trusted list, not on KoinDX's list, and how deep its deepest pool is.
- A "known code" list: tokens whose code hash matches an already-checked template.
- An official list with sources (Vortex bridge config, KoinDX token list) plus a "not these"
  list of known look-alikes, with the page re-checking symbol and decimals on chain.

**Quality and security notes**
- The look-alike map covers common Cyrillic and Greek letters only. Unicode's TR39 confusables data
  would catch more.
- A matching code hash says the transfer logic is known, not that the token is safe: its owner may
  still mint or upload new code.

**Cleanup for a public version**
- Keep the list as a JSON data file with a schema, and give every entry a source link and a "checked
  on" date. Leave out A Few Pools' own contracts and fee address.
- A scheduled check that re-reads every listed token on chain and opens an issue if anything changed.
- A short written process for adding a token by pull request.

## Item 14: TWAP price standard

**Files**
- `contracts/pool/assembly/proto/pool.proto` (`oracle_object`) and `get_oracle` in
  `contracts/pool/assembly/Pool.ts`.
- `contracts/pool/assembly/__tests__/pool-v2-oracle-exactout.spec.ts`;
  `docs/reviews/pool-v2-review.md` (independent review of the oracle).
- `js/koinprice.js`, `js/chart-history.js`, `scripts/market-history.mjs`.

**What is reusable**
- The oracle design: each pool keeps running totals of price times seconds in Q64.64, as 128-bit
  numbers stored in two 64-bit halves that wrap on purpose, updated before every swap, deposit and
  withdrawal. Average price between two reads = (total2 - total1, mod 2^128) / (time2 - time1) / 2^64.
  The tests cover exact totals, same-second trades and wrap-around.
- The review's warning: the average only means something over long windows on pools with real money.
- `koinprice.js`: a liquidity-weighted median across pools, ignoring pools under a set value,
  dropping outliers and then taking the median again, and a "thin" flag so alerts can hold back.
  This came from a real event: a pool lost about 99% of its money and a $4 trade moved KOIN 17%.
- `chart-history.js`: reads account history incrementally, re-reads a few entries to notice a
  rolled-back block, and checks saved data before trusting it.

**Quality and security notes**
- The oracle exists only in A Few Pools pools. Whether KoinDX pairs keep anything similar was not
  checked here; the standard's research step must check it.

**Cleanup for a public version**
- Write the standard fresh: the read method, the number format, the wrap rule and the averaging
  formula, plus a small reference reader with test vectors. Leave out A Few Pools' fee and role code.

## Item 13: Swap and quote routing standard (KoinDX, Trade Koinos)

**Files**
- `js/loopcore.js` (constant-product `amountOut`, integer math, KoinDX 0.25% fee).
- `js/swap.js`: routes of up to 3 hops, a split across up to 3 routes in 10 slices, one approve and
  swap per venue segment, a minimum per segment, solving for "you get" amounts.
- `js/route.js`: a read-only route finder across Koinos and Ethereum (KoinDX pairs API, GeckoTerminal).
- `scripts/xchain-gap.mjs`: uses prices you could really trade at, not a pool's mid price.
- Tests: `tests/site/swap-fast-quote.test.js`, `swap-unlisted-hop.test.js`, `impact-cap.test.js`,
  `rebalance-engine.test.js`.

**What is reusable**
- The quote math and its tests, the "minimum per segment" rule, and the lesson that a one-sided pool
  can show a price nobody can sell into.

**Quality and security notes**
- `swap.js` is large and tied to the page (DOM, wallet, fee). It builds transactions, so anything
  taken from it needs the independent review.
- Nothing in A Few Pools covers Trade Koinos. That part of item 13 starts from scratch.
- KoinDX's API is an outside service with rate limits; a standard should be able to quote from
  on-chain reserves alone.

**Cleanup for a public version**
- Define a quote interface (input, output, path, minimum out, price impact, venue) that any DEX can
  implement, with a reference quoter for KoinDX pairs read from chain. No aggregator fee.

## Item 5: Upgrade transparency

**Files**
- `contracts/pool/assembly/proto/pool.proto` (`upgrade_state`, `upgrade_event`,
  `upgrade_delay_event`): announce, wait 48 hours, upgrade within 7 days or announce again.
- `bot/src/chain.js` `upgradeState()` and `upgradeEvents()`; `upgradeWatch()` in `bot/src/bot.js`;
  `bot/test/upgrade-watch.test.js` (13 tests).
- `contracts/pool/deploy.js` and `js/prepared-upload.js`.

**What is reusable**
- The watcher logic, which works for any contract: read `get_contract_meta` (code hash and the
  `authorizes_*` permission flags), and scan the contract's account history for `upload_contract`
  operations that did not revert. Report each change exactly once.
- The announce-then-wait pattern as a recommended practice in the written standard.
- Prepared-upload checks (one operation, expected contract and payer, flags, fingerprint) as a
  "what to check before you sign an upgrade" list.

**Quality and security notes**
- The bot sends email through its own notifier. A public tool should publish results instead (a page
  plus a JSON file).

**Cleanup for a public version**
- A scheduled GitHub Action that watches a public list of contracts and updates a JSON file and a
  page. Contract list by pull request.

## Item 16: Block producer and node health board

**Files**
- `bot/src/chain.js` `head()` (stale head check) and `verify()` (the same reads checked against
  other nodes); `js/rpc-failover.js`.
- `.github/workflows/pool-stats.yml`, `market-history.yml`, `token-holders.yml`, `kit-watch.yml`.

**What is reusable**
- Health checks: does the node answer in time, is its head block recent, do several nodes agree.
- The free-hosting pattern: a scheduled workflow writes JSON snapshots to a data branch and a static
  page reads them. The workflows use `permissions: {}` by default and actions pinned to a commit.

**Quality and security notes**
- GitHub can run scheduled jobs late or skip one, so a board must show the age of its data.
- A Few Pools has no block producer data beyond Carl's own producer address, which stays out.

**Cleanup for a public version**
- A list of public nodes by pull request, checks from GitHub Actions, history in a data branch.

## Item 18: Research on fast back-to-back transactions

**Files**
- `js/mana-msg.js`, `js/wallet.js`, `bot/src/bot.js` (around its nonce handling, about line 704).

**What is learned**
- Code 104 "insufficient pending account resources": a node counts the mana every pending
  transaction from the same payer may use, up to each one's `rc_limit`, so a second send can be
  refused for a few minutes.
- A second transaction sent before the first is in a block can fail on its nonce; the bot simply waits
  a block.
- A Few Pools keeps `rc_limit` small (at most 5 KOIN, or sized to the swap) partly to reserve less.
- A submit that timed out must never be sent again blindly: it may already be in a block.

**Next step**
- Test these on the local test chain: how long the reservation lasts, whether a smaller `rc_limit`
  allows more sends in a row, and how to hand out nonces for several pending transactions.

## Also worth borrowing (applies to every tool)

- `vendor/SHA256SUMS`, checked in CI: third-party scripts pinned to an exact version and hash.
- Site tests for escaping, Content Security Policy, framing and a stale service worker
  (`tests/site/site-escape.test.js`, `site.rt-web-*.test.js`).
- Workflows with least-privilege permissions and actions pinned to a commit hash.

## Item 94: Price impact warning (part of the swap quote)

Apps that use the swap quote get one call, `priceWarning(quote)`, that says "this swap moves the price 12%" in plain words
before signing, and asks the person to confirm at 5% or more, so a big swap on a thin pool is not signed by accident.

- **Prior art:** Uniswap's interface warns at 3% and asks for a typed confirmation at 15%; 1inch and most wallets show a
  red "high price impact" line. The quote already carried `priceImpactBps` (fees included); nothing on Koinos turned it into
  a warning. Our levels are stricter (1% note, 5% confirm) because Koinos pools are thin.
- **Where:** `tools/swap-quote/src/format.js` (`IMPACT`, `priceWarning`), the swap quote page's impact line, and step 4 of
  "Running a quote" in the standard. No change to the quote format (no new version).
