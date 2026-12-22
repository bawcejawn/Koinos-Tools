# Mainnet readiness: every contract and sending tool

Stress test of 2026-12-06. Everything here was tested on a private local test chain only. Nothing was
sent to Koinos mainnet.

## Where each contract stands now (updated 2026-12-22)

The report below is the 2026-12-06 stress test; its fingerprints are the builds reviewed that day. Several builds
changed in later audit rounds, and the contracts were audited again on 2026-12-21 and 22 (not escrow
and cross-chain swaps, which A Few Pools runs). This table has the result; it wins over anything older further down. Before any upload compare the build the page offers with the
current one here (each tool's `contract/wasm.sha256`; `tests/docs-match-code.test.js` keeps this table current).

<!-- current-builds -->
| Contract | Current build | On mainnet | Before an upload |
| --- | --- | --- | --- |
| `tools/escrow` (Escrow) | `63e46048…` | **Version 1 is live** at `1JdWbd5SrK4rkmqNABubLr4q8JPbpq5vhJ` (no deals made yet). The current build is version 2 (AB-154 folded in on 2026-12-12: the take names the maker, a cancel records where the tokens went). The Base escrow version 3 build is `bafd13f6…` (same two changes). | A Few Pools owns escrow: no new upload from here. |
| `tools/multisig` (2-of-3 multisig) | `6b1eac37…` | each group uploads its own | Passed on 2026-12-22. Each group uploads its own from the page |
| `tools/token-launch` (Launch a token) | `fbf0c6a1…` | each person uploads their own token | **Partly paused on mainnet**: only a fixed supply with locked code can be launched. New version coming; it needs its own audit pass |
| `tools/book-rewards` (Book reward token BUN) | `3083ff7b…` | **live**, sealed (educational token) | none: sealed |
| `tools/book-flour` (Book taxed token FLOUR) | `5e6b4ff0…` | **live**, sealed (educational token) | none: sealed |
| `tools/book-sponsor` (Book Mana sponsor) | `fdc1ebd4…` | **live**: the first sponsor (`1PZcw…`, 1 KOIN cap) and the second one the book uses now (`1NxhsR51TNxSWQdADJMZNPWqo5VBReDDJY`, real claims ON) | none |
| `tools/gift-links` (Gift links) | `d6f5642a…` | no | Passed on 2026-12-22. Carl's upload, with his separate upgrade wallet (upgradeable openly: 2-day notice) |
| `tools/airdrop-claims` (Airdrop claims) | `856af71a…` | no | Passed on 2026-12-22 (build 6). Carl's upload, with his separate upgrade wallet (upgradeable openly: 2-day notice) |
| `tools/egg-hunt` (Egg hunt basket) | `3665d17f…` | no | Passed on 2026-12-22 for the site's own basket: Carl's upload, with his upgrade wallet. Baskets other people make are sealed, and wait for the next version |
| `tools/mana-sponsor` (Mana Station) | `09cda1df…` (/5) | **live**: Carl's own station runs /3 (`d4533ced…`) since 2026-12-19; /5 not yet | /5 passed on 2026-12-22: Carl announces it, waits 2 days, then uploads it to his own station with his upgrade wallet. Every new station is sealed and gives Koinos Tools 10% of each sale |
| `tools/dao-voting` (DAO voting) | `e25346f2…` | no | `/3` (late-vote rules) waits for its audit; `/2` (`d8555817…`) is dropped and never goes up. Carl's upload once he says yes to its permanent limits, **sealed** (it holds voters' locked tokens; Carl, 2026-12-16) |
| `tools/token-lock` (Token lock and staking) | `6198abf0…` | each person uploads their own | Passed on 2026-12-22. Each person uploads their own from the page |
| `tools/cross-chain-swap` (Cross-chain swap) | `7dbb7614…` | no, mainnet switch off | A Few Pools owns it |
| `tools/token-launch/splitter-contract` (Tax splitter) | `d39acf27…` | no, the page's mainnet switch is off | Passed on 2026-12-22. Waits for the new launch token version and Carl's own audit |
| `tools/community-polls` (Community polls) | version 1 | each community uploads its own | **New polls are paused on mainnet**, new version coming |
| `tools/game-kit` and `tools/boss-raid` (Game kit, Boss raid) | version in the repo | no | The pages refuse mainnet until Carl decides |
<!-- /current-builds -->

## The 2026-12-06 review

This is what was found that day, about the builds of that day. Several verdicts changed later: for what is cleared
now, use the table above. Six independent reviewers read
every contract without seeing each other's notes, and none found a critical or high problem. They and
the new stress tests found 16 smaller problems. All of them are fixed or written down below. Three
contracts changed because of this work: the launch token, the multisig and (in their own pull requests)
airdrop claims and the cross-chain swap. The book's two new contracts came later and got the same
treatment: two high problems in the Mana sponsor (ways to waste its Mana for free) were found and fixed
before anything went to mainnet.

| Contract or tool | Verdict on 2026-12-06 | Waiting on |
| --- | --- | --- |
| Launch a token (`tools/token-launch`) | **Pass** (then) | the new version (see the table above) |
| Token lock and staking (`tools/token-lock`) | **Pass** | nothing |
| 2-of-3 multisig (`tools/multisig`) | **Pass** (after this PR's fix) | nothing |
| Escrow (`tools/escrow`) | **Pass** (then) | Version 1 went live on 2026-12-08; later audit rounds changed the build (see the table above) |
| DAO voting (`tools/dao-voting`) | **Pass** (shared contract `/2`, 2026-12-08: retested and reviewed) | Carl's upload (one shared contract for every DAO) |
| Community polls (`tools/community-polls`) | **Pass** (then), with a note | the new version (see the table above) |
| Airdrop claims (`tools/airdrop-claims`) | **Pass** (PR 64's fixes merged inside PR 84) | Carl's upload |
| Airdrop sender (`tools/airdrop`) | **Pass** (after this PR's fix) | nothing |
| Cross-chain swap (`tools/cross-chain-swap`) | **Pass** (4 review fixes merged in PR 85); mainnet switch stays off | Carl's uploads, then one PR turns the switch on |
| Allowance revoke (`tools/allowances`) | **Pass** | nothing |
| Names (`tools/names`) | **Pass** | nothing (uses the existing Nicknames contract) |
| Book reward token BUN (`tools/book-rewards`) | **Pass** (after PR 95's fix); **live on mainnet** since 2026-12-07 | nothing |
| Book taxed token FLOUR (`tools/book-flour`) | **Pass** (after its independent review's fixes); **set up and funded on mainnet** since 2026-12-07 | The FLOUR/BUN pool is not on A Few Pools yet. The book now teaches FLOUR's sealed claim list (PR 151). Do not edit the sealed token. |
| Book Mana sponsor (`tools/book-sponsor`) | **Pass** (after PR 95's fixes); **set up and funded on mainnet** since 2026-12-07 | The cap is 1.0 KOIN of Mana per claim and is locked, but a real claim costs about 1.6 KOIN, so a second sponsor with a higher cap was set up (`1NxhsR51…`); the book's real claims use it (on). |
| Pay me links (`tools/pay-links`) | **Pass** (after its review fixes) | nothing (one plain token transfer, no new contract) |
| Gift links (`tools/gift-links`) | **Pass** (after its review fixes) | Carl's upload of the gift contract (Advanced, "Set up the gift contract") |

"Pass" means: independent review with every finding fixed or accepted, edge tests and a seeded random
run on a real local chain, and the full test suite green (CI then; since 2026-12-10 the same tests gate every publish).

## How to run every test yourself (Windows, fresh PC)

Paste this one line into PowerShell. It installs Node.js, Docker Desktop, git and the test browser if
they are missing, downloads the newest Koinos Tools, and runs every test, one after another:

```powershell
$c='ba8c6a735e1dba54b777561efba3f23aa13e0eb5'; $s=irm ('https://raw.githubusercontent.com/bawcejawn/Koinos-Tools/'+$c+'/tools/local-chain/install.ps1'); if (([BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes($s))) -replace '-') -ne '0ff53eb5ad0f1ad62e856809522d639a0fedd014cef7899a1b5f4c6c1fe27d49') { throw 'This is not the pinned install.ps1. Nothing was run.' }; & ([scriptblock]::Create($s)) -Commit $c -TreeSha256 '096778162624cc795dc6cd3277938e3d9e1ea1f47443199a865a4a57e09ab570' -FullCheck
```

It takes about 1 to 2 hours. At the end it prints `EVERYTHING PASSED` or the names of the tests that
failed, and saves `%USERPROFILE%\Koinos-Tools\test-results\summary.md`. If a test fails, send that file
and the failed test's `.log` file from the same folder. Copy them somewhere else first: pasting the line
again replaces the whole `Koinos-Tools` folder, logs included. If Docker Desktop was just installed, the line
stops and asks for a restart: restart, open Docker Desktop once, then paste the line again.

On a PC that already has the repo: `npm run full-check` (add `-- --only escrow,multisig` for just some,
or `-- --from multisig` to finish a run that stopped).

## Second review

A seventh reviewer then read every change in this pull request. It found no critical or high problem,
one medium (the multisig "nothing moved" check missed tokens with the older `token.transfer` event name;
fixed as described below) and seven low ones, all fixed: the stress tests now check the contract's
exact refusal words, the multisig page-size test checks every big proposal is listed, a confirmed airdrop
batch whose block is final no longer waits for a missing receipt, build 2 of the launch token now gets an
"older build" note, the full-check runner handles Windows folder names with `#` or `%`, and the secret
scan skips the test logs.

## What "hard edge testing" covered

Each contract's local-chain test (`npm run test:<tool>`) now ends with a **stress** part:

- **Seeded random runs against an exact model.** A test makes 40 to 80 random actions: good ones, bad
  ones, amounts of 0, 1, the exact balance, one more than the balance, and 2^64-1. It runs them on the
  chain and checks every balance, total and state against a small copy of the rules written in the test.
  Each run prints its seed. `STRESS_SEED=<seed>` replays it exactly, and `STRESS_STEPS=<n>` makes it longer.
- **The u64 limit.** Tokens with a supply of exactly 2^64-1 (the most a Koinos token can hold): selling
  all of it with a tax, staking rewards of 2^64-1 over one minute, and every token that can ever exist
  locked on one DAO vote.
- **Attacks.** Fake tokens, contracts that call back in, dApps that try to act for the person who signed,
  zero-amount tricks, raised taxes, mints, owner actions by strangers, and old tokens that answer "false".
- **Size limits.** The largest proposal, list or record each contract allows is stored and then read back.

| Tool | Stress part | Random run checks |
| --- | --- | --- |
| Launch token | max-supply token, every tax edge, zero-amount fakes, send to self | 120 transfers, burns, allowance spends and attacks; supply = sum of balances |
| Token lock | 2^64-1 rewards, a 2^63 stake beside a 1-unit stake, a dust staker | never pays more than funded; dust under 1,000 units of 2^64-1 |
| Multisig | 4096-byte proposals, a page of the biggest, a token that answers "false" | 60 propose / approve / revoke / cancel steps by owners and a stranger |
| Escrow | (existing attack tests) | 50 make / take / cancel steps with two tokens; the escrow always holds every open deal |
| DAO voting | all 2^64-1 tokens locked on one proposal, then all taken back | 40 votes and withdrawals; totals and balances match the model |

## Findings and what was done

Severity is the reviewer's: medium means "worth fixing before mainnet", low means "small or unlikely".

### Launch token (reviewed on 2026-12-06: build 3, `91e1a5a4…`; current build in the table at the top)

1. **Medium, fixed.** Any contract could send or burn **0** tokens "from" any wallet, which made fake
   history entries. A zero amount now never rides on an allowance.
2. **Medium, accepted and pinned by a test.** A pool with an allowance of X makes the seller pay X plus
   the sell tax. This is how pools have to work with this token (they approve the exact amount they
   sell), and the token's description says it.
3. **Low, fixed.** Tax was rounded down, so splitting a sell into many small ones paid no tax. It now rounds up.
4. **Low, fixed.** Tokens sent to the token's own address could be moved by whoever holds that address's
   key. Sending there is now refused.
5. **Low, fixed in the page.** After ownership is given up, the tax-free list can never change. The token
   description now says so and asks people to check who is on it.
6. **Info, fixed.** The newest-first allowance list was always empty.
7. **Info, fixed in the page.** Tokens on the first build (where an app could use owner actions) are now
   shown as a warning, not just a note.
8. Accepted, documented: the owner can mark any contract as a pool (the list is public), and multi-pool
   routers need to be marked tax-free.

Builds 1 and 2 were only ever on test chains, but they stay known to the pages so nothing breaks.

### Token lock (no contract change)

1. **Medium, documented.** A token that checks signatures itself (instead of the chain's authority
   check) would still trust the set-up key after sealing. All standard Koinos tokens (KOIN, KCS-4 tokens,
   our launch token) use the chain's check. Only lock tokens you trust, and prefer verified tokens.
2. **Low, documented.** A token that charges a fee to the sender on payout would make claims fail.
   Fee tokens are already refused on deposit.
3. **Low, measured.** Rounding dust: under 100 units of 2^64-1 in the stress runs. It stays in the contract.
4. **Low, open (page).** Anyone can make hundreds of tiny locks to slow the page's allowance check. The
   page says when the check is incomplete.
5. **Info, fixed.** The "add rewards" text now shows the real end date (it only moves later).

### Templates /2: token options and staking pool options (pull request 92)

New builds: launch token template /2 (build 4, `9e30f8a7…`) and token lock template /2 (build 3,
`579fad31…`). Older builds stay recognized. Every new option is shown on the page and in the wallet
scanner, and every risky power can only go down: minting has a cap and an end date (both only lower), a
team share sits in the token itself and vests over at least 30 days, launch limits and a trading start end
within 30 days, the tax burn share only goes up, pool limits only loosen.

An independent review of both contracts and the page code found:

1. **Critical, fixed.** In a pool with a lock time, anyone could stake 1 unit in someone else's name and
   restart their lock forever. Now only the staker's own wallet can stake in a locked pool. Chain test added.
2. **Medium, fixed.** An early exit gave up rewards based on the page's clock. The call must now say
   `accept_forfeit`, which only the warned path sets, so a clock running ahead can't give rewards away.
3. **Low, fixed in the text.** Rewards given up when no even payout is running wait for the admin's next
   funding; the page says so.
4. **Low, fixed in the text.** The team share line now says it is only fixed once the code is locked.
5. **Low, fixed.** The longest team unlock or minting time (3650 days) went past the contract's 10-year limit.
6. **Low, fixed.** Before trading opened the owner could also buy from a pool. Now the owner can only send
   to a pool (add liquidity) before it. Chain test added.

Stress: the token lock's u64 stress part now also runs a decaying payout and a bonus stream of 2^64-1 each
in one minute, next to dust stakers. On CI: rounding dust 111 (decaying) and 65 (bonus) units of 2^64-1,
never more paid than funded.

### Multisig (reviewed on 2026-12-06: `6ef3e83d…`; current build in the table at the top)

1. **Found by the stress test, fixed.** The Koinos SDK reads arguments and stored records into a 1 KB
   buffer by default. A proposal with more than about 1 KB of call data could be saved but never read
   back, so it could not be approved or cancelled. The wallet now has a 16 KB buffer, a proposal's calls
   may hold at most 4096 bytes in all (and 4096 per call), and a page of proposals stops before it gets too big. The page
   reads proposals one at a time if a page read fails, so no proposal can hide behind a big one.
2. **Medium, fixed in the page.** An old-style token that answers "false" instead of failing makes a
   proposal look done when nothing moved. After the second approval the page now looks for each token's
   transfer event (new and old event names) and, where one is missing, compares the wallet's balance
   before and after. It says plainly when nothing moved, and only then suggests proposing again.
3. **Info, fixed.** The wallet's own history now shows its proposals.
4. Accepted, documented: an owner can be a contract; DEX routers can't pull from the wallet without an
   approval; the second approver pays the Mana for the calls.

### Escrow (no contract change)

No contract finding. The reviewer confirmed: reentry is blocked, state is saved before tokens move,
and take and cancel-by-anyone can never both work at the same moment. **Risk that stays:** a token
chosen by the other side runs code inside your transaction. On mainnet the page refuses tokens that are
not on the verified list unless you tick a risk box, and third parties never cancel such deals.

### DAO voting (shared contract, 2026-12-08)

Carl chose one shared DAO contract (template `koinos-tools-dao-voting/3`) instead of one upload per DAO: it is
uploaded once, then anyone makes a DAO in it for about 1 KOIN of Mana. Same voting rules as `/1` (which never
went to mainnet), with every proposal and ballot keyed by its DAO number. Retested end to end (two DAOs on one
token kept apart, an evil-token DAO that tries to move other DAOs' tokens or call back in, a DAO on real KOIN,
the earlier attacks, the stress run).

Reviews: an independent review while building (no high or medium contract finding; its test gap and low
items fixed in PR 190), then the extra audit Carl asked for before any more uploads (thread "Audit every
contract before mainnet upload", commit 978eb98): no critical or high finding, no contract change; its asks are
in PR 190 (the KOIN test, the DAO list showing token, creator and an unverified warning, and the token-trust
note below). Carl's own audit bot also checks it before the upload.

**Risk that stays:** every DAO on a token trusts that token. A token whose owner can pause, freeze, blacklist
or tax transfers (including our launch-token template if the DAO contract is marked as a pool) can lock or
shrink withdrawals for every DAO on it. The page warns on tokens off the verified list.

No contract finding; double voting and every edge time hold, and a vote can't be made and taken back in one
transaction. Known limits (audit 2026-12-08, AB-008 and AB-011), by design:
- Tokens locked in the last block before the end and taken back in the next block keep their full weight, so
  borrowed or briefly held tokens can decide a close vote, and a block producer can order the last votes.
- The proposal threshold checks the proposer's balance only (nothing is locked), so the same tokens can start
  many proposals, and a threshold of 0 lets anyone start votes (spam). Pick a real threshold for a real DAO.
- DAO names aren't unique (the newest is listed first), so share your DAO by its number or link.
- Tokens sent straight to the DAO contract (not through vote) can never come out.
- The busy lock is per transaction (AB-001): Koinos keeps a called contract's writes when it ends in a failure
  its caller ignores (tools/local-chain/e2e/ignored-failure.e2e.js), so a plain flag could have frozen every DAO.

### Community polls (no contract change, one note)

1. **Medium, documented.** The "announce, then upload within 24 hours" upgrade rule needs two keys
   (owner and poll key), but it gives no advance notice: both steps can be in one transaction. Polls hold
   no tokens and are advisory, so this is written down instead of changed. If you want a real notice
   period (for example: upload only between 24 and 48 hours after the announcement), say so and it
   becomes a new build.
2. Low, documented: the owner can change a question's rule just before its first vote, and token-weighted
   polls can count the same tokens twice until someone recounts.

### Airdrop claims (PR 64, by its own thread)

Fixed there: a list whose total passes 2^64-1 is refused before anything is signed, and cancel and claim
re-read just before signing. Documented: anyone can take the next airdrop number each block, so an honest
first transaction can be refused (nothing is lost but Mana).

### Airdrop sender (fixed)

**Low, fixed.** A batch confirmed in a block that was not final yet was never checked again. If a
chain reorganization dropped that block, those recipients were never paid and the page said "done".
Now the next Continue or Check re-checks such batches and sends them again with the same transaction
number, so nobody can be paid twice.

### Cross-chain swap (its own thread)

The mainnet switch stays **off** until Carl's uploads. The reviewer found no critical problem, plus 4 to fix
before mainnet, all fixed in PR 85 (EVM build `b8c3f489…`): claim and refund refuse unknown Koinos tokens on
mainnet; the payment gets a fixed gas amount, so a griefer can't force a claim into "waiting"; token failures
after the secret is public leave the payment waiting instead of undoing the claim; and the first claim is
checked with a real call before the wallet opens.

Audit 2026-12-08 (AB-101): every lock contract now only uses lock numbers it handed out. New builds, none deployed
yet: Koinos `koinos-tools-htlc/2`, EVM `koinos-tools-htlc/3` and `afp-htlc-fee/2` (fingerprints in
`tools/cross-chain-swap/contract/wasm.sha256` and `evm/runtime*.sha256`).

Audit 2026-12-09, fixed 2026-12-10 (still none deployed, so the version names stay and the old builds are dropped): AB-113, every busy lock keyed by the transaction id, so
a failure a caller catches and ignores can't leave a lock contract busy. AB-115, (1) a sender whose own address
can't receive the coins any more (a USDC freeze) can send the refund to another wallet of theirs (`refund_to` /
`refundTo`: the sender only, from the deadline on, never to the contract; Koinos records where it went); (2) a
payment that arrives short (a token that taxes transfers) is recorded (Koinos `received`, EVM `PaidShort`), never
refused, because a refused claim still shows the secret and the receiver would lose everything. Each EVM payment
now reads the payee's balance too, so the page's claim gas went up (fee version 1,300,000; tests keep 15% above
the lowest passing claim). Before any deploy, A Few Pools' copy (`kt/`) must be synced from this repo: its pins
and its claim gas (`CLAIM_GAS`, `CLAIM_GAS_FEE`) still match the old builds of the same names, and it refuses the new
ones until then.

Audit 2026-12-11 (none deployed yet): new versions Koinos `koinos-tools-htlc/3`, EVM `koinos-tools-htlc/4` and
`afp-htlc-fee/3`. AB-149: a sender can lock with a hashlock only once, so one secret can never open two locks of the
same taker. AB-152: an EVM claim whose token moves only part of the amount counts as paid (`PaidShort`) instead of
reverting with the secret in it. The pages (same audit): AB-148, a first claim (it shows the secret) and the taker's
lock read the other lock again on a second node of another operator (`src/second-node.js` SECOND_RPC, required on a
mainnet) and stop on any difference; AB-149, a taker who reopens an offer is shown the lock they already made (or a
note kept when it was sent) and is never offered a second one; AB-151, the EVM deploy checks the creation code against
`evm/creation.sha256` before the wallet is asked and refuses a mainnet unless it is the mainnet step; AB-120, the test
key lives in `testing/` (never shipped) and registers only in Node. Cross-chain mainnet stays off until the follow-up
audit passes, and the second nodes are checked live (answers, CORS, rate limits) before the switch goes on. An EVM
claim can still revert with the secret in it when a token's balance can't be read after the transfer or more than the
amount moved: only listed tokens (each chain's own coin, Circle's USDC) are allowed on mainnet, which is the guard.

### Book reward tokens BUN and FLOUR (reviewed on 2026-12-06: `3083ff7b…`; current build in the table at the top)

Coins are made only by claiming an airdrop, once per wallet. A seeded random run of claims, sends,
allowances (direct and through a contract) and burns at the u64 edges is checked against a model: every
balance, the supply (always the sum of balances) and the allowance lists, both ways and one page at a time.
Found: the newest-first allowance list with no start point always came back empty. Fixed.

### Book taxed token FLOUR (new: `koinos-tools-flour-token/1`)

Carl, 2026-12-07: FLOUR is made like BUN (claims only), plus a 2% buy and 2% sell tax on pools the owner marks
(A Few Pools at set-up). All of the tax goes into the FLOUR/BUN pool: `run` (anyone) swaps half for BUN and adds
both halves, and the pool shares stay in the token (no method takes them out). Tested on a local chain next to BUN
and A Few Pools' real pool contract: taxes, runs, the 0.5%-of-the-pool cap, every owner rule, attacks on the
token's coins and pool shares (its own key, a co-signed transaction, a contract in the owner's transaction), a
sponsored claim, and a seeded random run that checks the books after every few steps (token FLOUR = waiting tax,
token BUN = BUN left for the next run, sum of balances = supply, pool books = pool balances).

Independent review: nothing lets anyone take the waiting tax or the pool shares, or trick `authorize`. Fixed:
many runs at one moved price in one transaction (sell, run, run, run, buy back) could pay once a lot of tax was
waiting, so now there is one run per block. The set-up page now accepts on mainnet only A Few Pools' pool and the
book's proven BUN. Said plainly, not changed: the shares are locked as long as A Few Pools' own code keeps them
(its owner can upgrade it, after an announcement); the owner's own first liquidity is NOT locked unless added with
`shares_to` = the FLOUR address; a spender approved for X moves X and the seller pays the tax on top; adding or
removing liquidity with a marked pool is taxed like a sell or a buy; the owner can mark any contract (at most 10)
until the role is given up.

### Book Mana sponsor (reviewed on 2026-12-06: `fdc1ebd4…`; current build in the table at the top)

The sponsor pays the Mana for readers' claims, so it was pushed hardest. Found and fixed:
- **(high) Free mempool flood.** One wallet could queue many copies of the same claim (back-to-back
  nonces). Each held back some of the sponsor's Mana until it expired, and only one could ever land.
  Now the sponsor pays only for a reader's next transaction by chain state: copies are refused at once.
  The book sends one sponsored claim per reader at a time.
- **(high, independent review) Padding.** A nonce padded with extra bytes was accepted, and the chain
  charges every byte to the sponsor before the claim runs, so a claim could be made to run out of Mana
  and fail at the sponsor's cost, again and again. Now the nonce must be in its shortest form and the
  whole transaction must be byte for byte what its fields encode to, under 1 KB.
- **(low) Supply overflow.** A claim that would take a token's supply past the maximum was still paid for,
  and then failed. Now the sponsor checks the supply first (tested exactly at the edge).
- The lowest Mana limit is now 7 million: the costliest claim there can be uses about 3.4 million on a
  local chain, a BUN claim about 2.5 million. Mana prices on mainnet move with use, so check one real
  claim's cost after set-up.
- Set-up and funding are done (2026-12-07). The live cap is 1.0 KOIN of Mana per claim, and it cannot
  be raised on this contract. A real claim costs about 1.6 KOIN of Mana, over the cap, so a second
  sponsor with a higher cap was set up later (`1NxhsR51TNxSWQdADJMZNPWqo5VBReDDJY`) and the book's real claims use it.
- Tested: padded and reshaped claims, the biggest token there can be, three wallets racing for the last
  claim in one block (one wins, the others are left out of the block and cost nothing), and a seeded
  random run of claims with Mana limits in and out of range. Every refusal happens before a block, at no
  cost to the sponsor.

What stays: anyone can make new wallets for free and claim each airdrop once with each, which spends the
sponsor's Mana. That is by design (Carl, 2026-12-06): the sponsor's Mana refills over about 5 days, which
caps how much it can spend in a day.

The local test chain now leaves a transaction out of a block when the chain refuses it at block time, as a
real block producer does (before, the whole block failed).

### Pay me links (item 53, no contract)

One KCS-4 transfer with the memo `pay:<id>`, checked field by field before and after the wallet signs. The
local-chain test ends with a seeded random run (part payments, noise with other memos, more than the payer
has) checked against a model of what each link was paid. The independent review found:

1. **High, fixed.** One delivery could count for two transfer calls in the same transaction (or two links),
   and a call that named the payee first and another wallet last was read as paying the payee (the token
   keeps the last copy of a field). Now every transaction's deliveries are shared out once, repeated fields
   are refused, and token events keep the last copy of a field too.
2. **Medium, fixed.** Only the newest 500 history entries are searched: if that is not the whole history,
   Pay stops until the person ticks "I asked them: it is not paid yet".
3. **Medium, fixed.** A token's symbol and name are one short plain line; a token that calls itself KOIN
   but is not the real KOIN is flagged in red.
4. **Low, fixed.** The payee paying itself, and a tax taken back out of the payee, no longer count.
5. **Found while testing, fixed.** A part-paid link now sends only what is left (it used to send the full amount again).
6. **Low, fixed.** Link ids are unbiased; fast tests now cover every wallet-tamper check.

A node's history can lag its blocks: until it catches up, the page trusts the receipt stored with the
block itself (never the one from sending).

### Gift links (item 54, new contract `koinos-tools-gifts/2`)

The escrow's safety patterns (lock first, fee tokens refused, direct calls only, sealed code). The chain test
covers make, claim, take back, expiry, a claim copied from the network and pointed at another wallet, a relay
contract, a fee token, the deploy key, and a seeded random run that checks the contract always holds every
open gift. The independent review found:

1. **Critical, fixed.** Anyone could put a decoy gift (for example a fake token named KOIN) on someone else's
   gift key; the claimer's page would then claim the decoy and run the fake token's code in a transaction the
   claimer signed. Now the gift key must sign the gift put on it (giver, token, amount, expiry, this chain and
   contract), each key opens one gift ever, and the page claims exactly the gift it showed.
2. **High, fixed.** A giver could gift a fake token. On mainnet, making or claiming a gift in a token that is not
   on the verified list now needs a tick on "I understand the risk"; the token address is always shown, and
   nobody but the giver is offered to send back an expired unverified gift.
3. **Medium, fixed.** The header's Connect wallet replaced the link's `#`, losing the gift key on reload
   (`site/assets/wallet.js` now keeps a `#` that carries data).
4. **Low, fixed.** The key leaves the address bar once the gift is claimed; the page says the giver can take a
   gift back until a claim lands; a token's own error text is labelled as the token's.

**Free to claim (2026-12-06).** The giver adds 0.2 KOIN and the gift contract pays its claim's Mana, so a wallet with
no KOIN can claim. The chain test claims a TKN and a KOIN gift to an address that never had anything (about 6 and
3 million Mana used), and checks that the contract refuses to pay for: another key as payee, two signatures, a Mana
limit under 0.1 KOIN, over 0.5 KOIN or over what the giver added, a nonce other than the key's first, a claim signed
for another wallet, padded arguments, an extra operation, a take-back, a plain KOIN transfer, and a gift with no
KOIN added. One paid try per gift; a used or tried try keeps the 0.2 KOIN in the contract (KOIN spent as Mana can't
move until it refills), otherwise it goes back to the giver. The browser test claims with no wallet app at all. A free claim the token refuses (a test token that freezes
transfers) is turned away by the node before any block, so nothing is paid and the link claims for free later; addresses with a typo (bad checksum) are refused by the
page and the contract. The KOIN address is set once by `initialize`; the page refuses any other than the real KOIN on
mainnet, but on test networks it trusts the address given at deploy (the local kit has no name service to ask).

### Allowance revoke and names

No findings. The revoke transaction is checked byte for byte (approve, the listed spender, value 0), and
names only mint the exact checked name to the connected wallet. Both show chain text as plain text.

## Risks that stay, for every contract

- **Code can't be changed after upload.** That is what makes them safe to trust. It also means a bug
  found later can't be patched: people would move to a new build.
- **Unknown tokens run their own code** inside the transactions that use them. The pages warn or refuse
  on mainnet; people can still sign anything in their own wallet.
- **Upload accounts.** Always upload from a brand-new Kondor account that has never been used. Never
  reuse that account, and never give it an allowance. The pages check this and refuse otherwise.
- **Not covered here:** Kondor itself, the Koinos nodes, and A Few Pools' contracts (we call them, we
  don't test their code).

## Mainnet deploy order (Carl's clicks)

Claude never does any of these. Do them in this order, one at a time, and stop if anything looks
different from what is written here.

**Before anything:**
1. Check the table at the top: upload only what it says has passed.
2. On a spare PC, paste the one line from "How to run every test yourself". Wait for `EVERYTHING PASSED`.

**Gift links, airdrop claims, the site's egg basket and Mana Station** are upgradeable openly (2-day notice, a separate
upgrade-only Kondor account): follow [ops/upgradeable-contracts.md](ops/upgradeable-contracts.md). The upgrade
wallet's address is already in the code.

**For each shared contract you upload (airdrop claims first; escrow only if A Few Pools will use it):**
1. Open Kondor, click your account name at the top, then **Create new account**. Name it after the
   contract (for example "Claims contract"). Never use this account for anything else.
2. From your main account, send it the KOIN the page shows for the upload (the page shows the Mana it
   needs). The KOIN left in it stays there for good, by design, so send only what the page asks for.
3. Open the tool's page on koinos-tools.pages.dev, open **Advanced**, pick **Mainnet**, and
   use the upload step. Pick the new account in Kondor when it asks.
4. Read Kondor's window. Check that it says **upload contract**, from the new account, then click **Sign**.
5. Copy the contract address the page shows and send it to Claude. Claude adds it to the tool in a pull
   request, and the page then uses it.
6. Before anyone uses it (audit AB-007): open the new account on an explorer and check it sent exactly ONE
   transaction: the upload_contract followed by its initialize (no approve, no transfer). The only other entry is the
   KOIN you sent in. A copy of our code
   uploaded together with an approve would pass the page's code check. The pull request that adds the address
   also pins it, so the page then refuses look-alike copies.

**Per-person contracts** (launch token, token lock, multisig, polls) need no upload from you; the table at the top
says which are paused on mainnet. The DAO
voting contract is shared: one upload, then every DAO is made inside it. Anyone
uses them from the page. For your first real one, start small: launch a test token with a tiny supply,
or put a small amount in a token lock, and check the result on the page before doing anything big.

**Already set up (2026-12-07):**
- BUN, FLOUR and the book's Mana sponsor are on mainnet and funded. They were built, stress-tested and
  reviewed (PR 86, PR 95). A claim costs about 1.6 KOIN of Mana and the first
  sponsor's cap is 1.0, locked, so a second sponsor was set up and the book's real claims use it. The FLOUR/BUN pool
  was not created yet. Do not edit the sealed tokens.

**Later, when they are ready:**
- Cross-chain swaps: the 4 review fixes are merged (PR 85). Upload on Koinos and on each EVM chain, send
  the addresses, and Claude turns the mainnet switch on in a pull request.
