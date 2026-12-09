# Sources for the new tools (roadmap orders 11 to 19)

Research note, 2026-12-05. Carl picked nine more tools for the roadmap. For each one this note says
what already exists in Carl's other two projects and in the Koinos community, and what we can reuse.

Both of Carl's repos were only read, never changed:

- [bawcejawn/A-Few-Pools](https://github.com/bawcejawn/A-Few-Pools) at commit
  [`21d54da`](https://github.com/bawcejawn/A-Few-Pools/tree/21d54dab7831954b492cecf483806eacb8c6a192).
- [bawcejawn/KnodeGames2](https://github.com/bawcejawn/KnodeGames2) at commit
  [`81f8935`](https://github.com/bawcejawn/KnodeGames2/tree/81f8935cfb288f7d4e90ff2b143b75a2c9665604).

Every path below is a path in one of those repos at that commit. AFP means A Few Pools, KG means
Knode Games.

## Read this first: the licenses

- **A Few Pools** is source-available, all rights reserved (its `LICENSE`, version 1.2). Carl decided
  on 2026-12-05 that code may move here piece by piece: only in the pull request of the tool that
  needs it, cleaned up, naming the source file and commit, and saying that Carl releases that part
  under MIT. See [a-few-pools-reuse.md](a-few-pools-reuse.md).
- **Knode Games** is proprietary: "No permission is granted to copy, modify, distribute ... or create
  derivative works". So from KG we take **ideas only** (what to check, what to show, what went wrong)
  and write our own code. Copying any KG code needs Carl's written permission first, recorded in that
  tool's pull request.
- Neither repo's addresses, keys, bot settings, fee logic or branding come over.

## Summary

| Order | # | Tool | Best seed in Carl's repos | Community prior art | Help |
|---|---|---|---|---|---|
| 11 | 20 | Contract ABI registry | AFP `bot/src/chain.js` contract meta read; AFP ABI files | On-chain contract metadata (governance-added system call) | High |
| 12 | 19 | Transaction explainer | AFP review box (`js/pools.js` `review()`), `js/prepared-upload.js` | Kondor shows operations; explorers decode after the fact | Medium |
| 13 | 21 | Wallet safety scanner | AFP `js/token-safety.js`; KG `web/names.js` look-alike folding (idea only) | None found | Medium |
| 14 | 22 | Mana calculator | KG `web/mana.js` (idea only); AFP Mana lessons | docs.koinos.io Mana pages | High (math is simple) |
| 15 | 23 | Governance tracker | Nothing | docs.koinos.io governance; Julián González's posts and gov-poll | Low (new work) |
| 16 | 24 | Public node list | AFP `js/rpc-failover.js`; KG `bot/node.ts` two-node check (idea only) | No shared, checked list found | High |
| 17 | 25 | Token holders and supply | AFP `scripts/token-holders.mjs`, `js/holders-live.js` | Explorers show some holders | High |
| 18 | 26 | Event alert recipes | KG `bot/watch.mjs` (idea only); AFP alert workflows | None found | High |
| 19 | 27 | Name lookup and nicknames | KG `web/names.js`, `docs/NAMES.md` (ideas only) | Koinos Nicknames contract, KAP domains | High for the design |

## Item 20: Contract ABI registry

**In Carl's repos**
- AFP `bot/src/chain.js` already reads a contract's metadata through `contract_meta_store.get_contract_meta`
  or `chain.get_contract_meta`. That is where a contract can publish its own ABI on chain.
- AFP keeps hand-copied ABIs (`js/abi.js` for the KoinDX router, `js/poolabi.js`, `js/basketsabi.js`,
  `js/votesabi.js`). KG has `bot/token-abi.ts`. These show the need: every app copies ABIs by hand.

**Community**
- Julián González's 2023 governance proposal added a `get_contract_metadata` system call
  ([post](https://hive.blog/koinos/@jga/gov-proposal-get-contract-metadata)).
- koilib can fetch an ABI from a node for contracts that uploaded one.

**Plan**
- First read the ABI from the chain. Only when a contract has none, use a file in this repo, one per
  contract, each with its source link and the code fingerprint it matches (ties in with source
  verification, order 4). A test checks every file parses and names its source.

## Item 19: Transaction explainer

**In Carl's repos**
- AFP `js/pools.js` `review()` shows every call in a "review box" before the wallet opens, in plain
  rows. This is the user-facing idea we want, as a stand-alone page.
- AFP `js/prepared-upload.js` decodes a transaction file and refuses anything unexpected (another
  payer, an extra operation, a different code fingerprint). Good list of checks.
- AFP `js/mana-msg.js` turns node errors into plain words.

**Community**
- Kondor wallet shows the operations it is asked to sign; explorers decode a transaction only after it
  is sent. Nothing found that explains a transaction in plain words before signing.

**Plan**
- Read only: paste a transaction (or open a link), decode each operation with the ABI registry, and say
  "This sends 5 KOIN from you to @name" style sentences, with warnings for allowances, uploads and
  unknown contracts. It never signs. Tested with transactions built on the local chain.

## Item 21: Wallet safety scanner

**In Carl's repos**
- AFP `js/token-safety.js`: safety card for tokens not on the official list, thin-pool warning,
  known-code check, blocked list.
- KG `web/names.js`: folds look-alike characters (Cyrillic and other scripts, 0/O, 1/l/I) before
  comparing names. Idea only (KG is proprietary).

**Community**
- None found for Koinos. On other chains, tools like revoke.cash do the allowance half.

**Plan**
- Combine three earlier items: allowances (order 3), source verification (order 4) and the token list
  with look-alikes (order 5). The scanner is one read-only page that runs all three on an address.

## Item 22: Mana calculator

**In Carl's repos**
- KG `web/mana.js`: a read-only Mana gauge. Max Mana equals the KOIN balance, used Mana comes back
  evenly over 5 days, and `chain.get_account_rc` gives the Mana available now. Idea only.
- AFP has Mana costs from real mainnet receipts and plain-word Mana errors (see
  [a-few-pools-reuse.md](a-few-pools-reuse.md), item 11).
- Our own [koilib fixes](../../tools/koilib-fixes/) already measure Mana per operation on the local chain.

**Community**
- [docs.koinos.io/overview/mana](https://docs.koinos.io/overview/mana) explains Mana.

**Plan**
- Pure math module (tested) plus a page: enter an address or a KOIN amount, see Mana now, time to full,
  and how many of each common action it covers, using the measured costs from koilib fixes.

## Item 23: Governance tracker

**In Carl's repos**
- Nothing about Koinos governance proposals. (AFP's roadmap votes and KG's vault votes are their own
  contracts, not chain governance.)

**Community**
- [docs.koinos.io/overview/governance](https://docs.koinos.io/overview/governance): proposals go
  through review (about 1 week), voting by block producers (about 2 weeks; 60% of blocks, or 75% for
  governance changes) and an application delay (about 1 week).
- Julián González's posts announce proposals; his `gov-poll` project polls the governance contract.

**Plan**
- New work: read proposals from the governance system contract, show stage, votes so far against the
  threshold, and dates, all as escaped text. Tested against a proposal made on the local chain.

## Public node list with health checks (was item 24; since PR 41 part of item 16, the network health page)

**In Carl's repos**
- AFP `js/rpc-failover.js`: time limits per call, failover only when a node fails (never when the chain
  refuses), never sends a transaction twice. Already reused in koilib fixes.
- KG `bot/node.ts` and `bot/watch.mjs`: treat a node whose head block is old as down, and compare two
  nodes before trusting an answer. Ideas only.

**Community**
- Public nodes exist (for example api.koinos.io and api.koinosblocks.com), but no shared list that is
  checked and published was found.

**Plan**
- A `nodes.json` list plus a free scheduled GitHub Action that checks each node (answers, head block
  fresh, same chain id as mainnet) and publishes the results for apps and for the health board (order 9).

## Item 25: Token holders and supply

**In Carl's repos**
- AFP `scripts/token-holders.mjs` and `.github/workflows/token-holders.yml`: Koinos has no "list all
  holders" call, so it reads the token's own history, collects every account its events touched, then
  asks each one's balance, a bit more each run. AFP `js/holders-live.js` does the same in the browser.
- KG `web/pulse.js` shows KOIN and VHP supply. Idea only.

**Plan**
- Port the AFP holder-walk piece by piece (with Carl's MIT release), drop AFP's token list and branding,
  and test it on the local chain with a token that has many holders.

## Item 26: Event alert recipes

**In Carl's repos**
- KG `bot/watch.mjs` with `.github/workflows/watch.yml`: a free scheduled Action that makes its own run
  fail when a node goes quiet, so GitHub emails the owner. No paid service, no secret needed. Idea only.
- AFP `.github/workflows/vhp-alert.yml` and `kit-watch.yml`: scheduled Actions that open or update a
  GitHub issue as the alert.

**Plan**
- Copy-and-use workflow files: "transfer to my address", "contract code changed", "my node stopped
  producing". Each reads only public data, needs no keys, and alerts by failed run (email) or issue.

## Item 27: Name lookup and nicknames

**In Carl's repos**
- KG `docs/NAMES.md` and `web/names.js`: shows a wallet's Koinos @name next to its short address (so a
  name never stands alone), hides names that imitate official names, folds look-alike characters, and
  only trusts a name both of two nodes agree on. KG `web/names-page.js` lets a player check a name with
  the contract's `verify_valid_name` and create it with `mint` signed in their own wallet. Ideas only.

**Community**
- [Koinos Nicknames](https://hive.blog/koinos/@jga/nicknames) by Julián González: free @names with no
  expiry, letters, numbers, dots and dashes, and a rule that a new name must differ by at least
  3 characters from existing ones. Names can be traded on Kollection.
- [KAP domains](https://kap-domains-bucket.s3.us-east-1.amazonaws.com/kap-whitepaper.pdf): `.koin` names.

**Plan**
- Lookup both ways (name to address, address to name) with look-alike warnings, then "create your own
  @name": check it with `verify_valid_name`, mint it in the user's own wallet. Minting builds a
  transaction, so it needs the independent review and a local chain test with the nicknames contract.

## Item 33: Preview before signing, for apps

**In Carl's repos**
- AFP `js/pools.js` `review()` shows a review box before the wallet opens. Item 33 makes that idea a
  drop-in any app can add, built on the transaction explainer (item 19).

**Community**
- [Kondor](https://github.com/joticajulian/kondor) shows the operations it is asked to sign, decoded
  when the app passes its ABIs, but not in plain sentences and with no risk warnings. Nothing found
  for Koinos apps that explains a transaction before signing.
- Other chains: wallets like Rabby and Coinbase Wallet preview transactions before signing, and paid
  services (Blocknative, Tenderly) sell previews to apps. Item 33 is free and needs no server.

**Plan**
- One script tag (pinned with an integrity hash) that wraps the app's signer: `signTransaction` and
  `sendTransaction` first open a box with the explanation and Continue / Cancel. Cancel throws before
  the wallet is asked. The explanation runs in a sandboxed frame from this site, so nothing it loads
  runs in the app's page. Tested with real transactions on the local chain.

## Item 75: Approval alerts

**Real-world use.** A wallet signs an approval on a fake site without noticing. An email within the hour lets the
owner cancel it in the allowance checker before the spender drains it.

**What exists (checked 2026-12-08).** No Koinos wallet or explorer sends approval alerts. On other chains, wallet
monitors (for example Revoke.cash and Forta-style bots) alert on new approvals; we build the same idea as one more
read-only recipe in our existing GitHub Action, with no code copied.

**How it is built.** A new `approvals` recipe in `tools/event-recipes/src/recipes.js`: it reads the wallet's recent
history (read only), decodes each KCS-4 `approve_event` with fixed code (`decodeApprove`), and reports only approvals
the wallet itself GAVE with a value above 0 (not cancels, not approvals others gave it, not reverted transactions).
Each finding names the spender, the amount ("all of your KOIN (no limit)" for an unlimited one) and links to the
allowance checker for that wallet. The allowance checker links back with `?recipe=approvals&address=...`, which the
alert page now reads.
