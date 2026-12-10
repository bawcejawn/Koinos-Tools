# Contract templates: escrow, DAO voting, fair sale, raffle

What already exists in the Koinos community for each template, what we reuse, and why each one is
built the way it is. Checked 2026-12-05. The token launch, token lock and multisig templates have
their own notes.

## Item 39: Escrow for OTC and P2P deals

**What exists.** No general token-for-token escrow is published for Koinos. The closest is
[Koinos Atomic Swaps](https://hackmd.io/@fbslo/koinos-atomic-swaps-faq) by fbslo
([code](https://github.com/fbslo/koinos-atomic-swaps)): hash-time-locked swaps between Koinos and EVM
chains (BNB Smart Chain, Polygon, Avalanche). It is the starting point for the cross-chain follow-up
Carl asked for, not for a same-chain swap, where a hash lock adds steps without adding safety. KoinDX
and A Few Pools are pools (price set by a formula), not person-to-person deals.

**What we reuse.** The safety patterns of Carl's A Few Pools pool and votes contracts, released by him
under MIT for this repo (Carl, 2026-12-05: "use the other code and apps as resources"): `authorize`
that lets only the contract's own code act for its address, the reentrancy lock, and checked token
calls that revert with the token's own error. Written fresh for the escrow; no file is copied.

**Design, and why.**

- One shared contract holds many deals, so people trade without deploying anything. It has no owner,
  no fee and no pause, and its code can never change (uploaded with all three `authorizes_*` switches on;
  `authorize` refuses uploads and every transaction signed with its key).
- Token for token only, in one step (`take`): the taker pays the maker directly and receives the maker's
  tokens in the same call. Nobody ever sends first, so no judge or arbiter is needed. A deal paid
  outside the chain (cash, bank, another chain) can't be enforced by a Koinos contract; the page says so.
- The maker can cancel until the deal is taken; after the deadline anyone can return the maker's
  tokens, so they never get stuck. Deadlines are at most 366 days.
- Tokens that keep a fee on transfers are refused: `create` checks the escrow received exactly the
  amount, `take` checks the maker received exactly the price and that the escrow's own balance of the
  price token did not move, and every payout checks exactly the amount left. Every deal is always fully
  backed, even if a token misbehaves.
- KCS-4 tokens (like the Koinos Box token) only let a contract move a wallet's tokens with an
  allowance, so the page puts an `approve` for the exact amount in the same transaction. KOIN-style
  tokens that check the signature directly need no approve.
- Measured on the local chain: deploy about 1.1 million rc; make a deal about 5.6 million rc
  (approve included); take about 5.7 million rc.

**Cross-chain (follow-up).** Hash-time-locked swaps, as in Koinos Atomic Swaps: both sides lock on their
own chain behind the same secret, the first claim reveals it, and each side gets a refund after its
timeout (the Koinos side's timeout is shorter than the other chain's). Trustless, but each person must
come back and claim before their deadline. Test networks only until Carl decides on mainnet.

## Item 40: DAO voting

**What exists.** The Koinos chain's own governance contract ("the world's simplest DAO",
[Koinos blog](https://medium.com/koinosnetwork/the-worlds-simplest-dao-d6c1f65f8292),
[docs](https://docs.koinos.io/overview/governance)) is only for chain upgrades: block producers vote by
producing blocks, and proposals cost burned KOIN. Our [governance tracker](../../tools/governance/) reads
it. No ready-made contract lets a community vote with its own token. Carl's A Few Pools has a roadmap
votes contract (yes/no choices, tallies, events, a one-time set up signed by the contract's own key).

**What we reuse.** From the A Few Pools votes contract (reviewed at commit 7e0ae68), released by Carl under
MIT for Koinos Tools (2026-12-05): the yes / no / abstain choices, the tallies kept on each proposal, the
events, and the check that `initialize` is signed by the contract's own key. From the A Few Pools pool and
votes contracts: the reentrancy lock and the `authorize` that allows only the contract's own calls.
Written fresh around those parts; no file is copied whole.

**Design, and why.**

- One contract per community, with rules fixed for good in the deploy transaction: the token, how many
  tokens a wallet must hold to start a vote, the minimum turnout (quorum), the shortest and longest vote
  (1 to 90 days) and the share of yes needed (50% to 100% of yes + no). No owner, no fee, no upgrade.
- Votes count **locked** tokens. A snapshot of balances would need the token's help (most Koinos tokens
  keep no history), and counting live balances lets someone vote, move the tokens and vote again.
  Locking fixes both: the contract holds the tokens until the voter takes them back. The cost: tokens
  locked on one vote can't vote on another at the same time.
- Withdrawing before the end takes the vote back too; after the end the vote stays counted, and anyone
  may return a voter's tokens to that voter (never to anyone else), so tokens can't get stuck.
- The result is worked out when read, never stored, so it can't be set wrongly: turnout too low if
  yes + no + abstain is under the quorum, else passed when yes is more than the chosen share of
  yes + no. The math can't overflow (the contract refuses a vote that would push the totals past u64).
- Fee-on-transfer tokens are refused, as in the escrow, so every vote is fully backed.
- A vote records a decision; it does not move money by itself. Making results act on their own
  (a treasury that pays when a vote passes) is a larger, riskier template, left for later.
- Testing the end of a vote: the local chain uses real time and votes last at least a day, so the
  end-to-end test also builds a TEST ONLY copy where an hour is one second, used for results and
  after-the-end withdraws.

## Item 41: Fair sale with a bonding curve

**Removed 2026-12-06** at Carl's request: the page, contract and tests were taken off the site and out of the
repo (they are still in git history). The notes below are kept as research.

**What exists.** A web search and a look through the Koinos resources found no bonding-curve or step-price sale
contract for Koinos. Elsewhere, bonding curves mostly power meme-coin launchpads (a platform that takes fees and
moves the money into a pool when a target is hit). Carl asked for a simple template, not a launchpad, so this is a
contract each creator runs alone, with no platform, no fee and no pool step.

**What we reuse.** The one-time `initialize` signed by the contract key, the reentrancy lock and `authorize` from
the A Few Pools votes and pool contracts (MIT for Koinos Tools, Carl, 2026-12-05), as in the DAO voting template.
Written fresh around them; no file is copied whole.

**Design, and why.**

- **Steps, not a smooth curve.** The supply is cut into 1 to 100 equal steps, and the price rises evenly from the
  start price to the end price. A table of steps is easy to read and check ("the first 10% at 0.001 KOIN, ..."),
  and the math needs only one multiplication and division per step (128-bit, with the pinned as-bignum that
  the Koinos SDK already uses). One step means one fixed price.
- **Exact and path-independent.** V(x), the value of the curve up to x sold, rounds each part down. A buy pays
  V(after) - V(before), and a sell-back gets V(before) - V(after). So the sale always holds exactly V(sold),
  can always pay everyone who sells back, and splitting or ordering trades can't gain or lose a base unit. The page
  works prices out with the same integer math, and the end-to-end test checks it against the contract after
  every trade.
- **Sell-back until the end; the creator is paid only after it.** Buyers can change their minds, and the
  creator can't take the money and leave early. Only tokens a wallet bought from the sale can be sold back
  (the contract counts them per wallet): otherwise the creator, or anyone holding the token from elsewhere,
  could sell outside tokens in and take the buyers' money before the end (found by the independent review).
  What the curve still allows: an early buyer, the creator included if they buy, can sell back at the higher
  price later buyers pushed it to, which lowers what those later buyers get back. The page says so. After the end, anyone can finish: the money raised and the unsold
  tokens go to the creator, and nothing can be bought or sold any more.
- Buys and sell-backs carry a most-to-pay / least-to-get limit (the page leaves 1% room), so a trade that
  lands just before yours can't surprise you.
- Fee-on-transfer tokens are refused, as the token for sale and as the pay token, so every sold token is fully
  paid for.
- What it does not do: no minimum raise, no cap per wallet (anyone can use many wallets), no pool afterwards.
  The creator can add liquidity to a pool after finishing, by hand.
- Testing the end: sales last at least a day, so the end-to-end test also builds a TEST ONLY copy where an
  hour is one second.

## Item 42: Raffle and giveaway with provably fair winners

**What exists.** [WinFairly](https://github.com/bawcejawn/WinFairly) (Carl's repo, read access only, no license
file) is a hosted giveaway app whose public draw spec (`docs/DRAW_SPEC.md`, "WinFairly v1") picks winners from
an entry-list SHA-256 and five future Koinos block ids, with a SHA-256 number stream and rejection sampling. It
also stamps each giveaway on chain from a server wallet. No free, self-run Koinos raffle page was found.

**What we built and why.**
- **The same draw as WinFairly v1**, written again from the spec (no code copied, since the repo has no license)
  and checked against its published test vectors. A draw made here gives the same winner and alternates as
  WinFairly for the same list and blocks, so the two can check each other.
- **No contract and no wallet.** The fairness comes from publishing the list's fingerprint before the deciding
  blocks exist, not from holding money, so nothing needs signing and there is nothing to steal. The page is
  read only. The host posts the fingerprint, the start block and the list file in public; anyone checking
  compares the post's time with the start block's time, which the result shows.
- **More than one winner** (up to 100), announced at lock: the picks go on along the same number stream, so
  the first pick is always the WinFairly v1 winner, and one winner is exactly WinFairly v1.
- **Deciding blocks:** T = H + 200 (about 10 minutes after lock), blocks T to T+4. Koinos makes a block at
  every height, so these are the spec's "first five blocks at T or higher". The draw waits until T+4 is
  irreversible, so a short reorg can't change the result.
- **What it does not do:** it can't stop a host who never publishes the fingerprint, or who locks several lists
  in secret and publishes only one. Entrants should only trust a draw whose fingerprint was posted in public
  before the start block. A host could also keep entrants out of the list; publishing the list lets people
  check they are in it.

## Item 44: Cross-chain swaps

**What exists.** [Koinos Atomic Swaps](https://github.com/fbslo/koinos-atomic-swaps) by fbslo (MIT, 2022):
hash-time-locked swaps between Koinos and BNB Smart Chain, Polygon and Avalanche. Its Koinos contract is
upgradeable, uses keccak for the secret, and the EVM side handles ERC-20 only. Bridges (for example wrapped
tokens) exist, but they ask people to trust the bridge. No maintained, published HTLC for Koinos today.

**What we reuse.** The idea and the order of steps from fbslo's design (read only, nothing copied), and the
escrow's checked Koinos send (network check, dry run for Mana, what the wallet signed equals what was built).

**Design, and why.**

- One shared HTLC contract per chain, code that can never change: Koinos with all three `authorizes_*`
  switches on; Solidity with no owner. Pages accept a contract only if its code fingerprint matches the build
  published here, so a fake contract named in a link is refused.
- SHA-256 secrets (32 bytes), because both Koinos (`sha2_256` system call) and the EVM (precompile) have it.
- The second locker (the taker) gets the shorter deadline: at most 24 hours and always at least 12 hours
  before the maker's 48, so the taker can always claim after the secret is public. The taker refuses to lock
  if less than 2 hours would be left; the maker refuses to claim a lock that ends within 15 minutes.
- Exact amounts only: the Koinos contract checks the balance it received, the EVM contract too (fee-on-transfer
  tokens are refused) and supports tokens that return nothing (USDT style). EVM approvals are for the exact amount.
- Anyone may claim (the coins only go to the receiver) and anyone may refund after the deadline (the coins only
  go back to the sender), so nothing gets stuck if a person is away.
- Main coins plus common bridged tokens: each chain's native coin and Circle's test USDC
  (developers.circle.com, checked 2026-12-05).
- Test networks only, as agreed with Carl: the library refuses EVM mainnet chain ids and Koinos mainnet.
- Tested on a local Koinos chain and a local EVM chain (npm hardhat node; its development accounts are unlocked,
  so no keys are handled), including reentrancy and fee-token attack contracts on both sides.


## Item 157: Giveaway picker, no wallet needed

**Real-world use.** Carl (2026-12-09) wants reach outside crypto: streamers, teachers and clubs pick winners from a
list of names and want nobody to doubt it. The raffle already needed no wallet; the step that put people off was
loading a list file to check a draw.

**What exists (checked 2026-12-09).** Online name pickers (wheel spinners, random.org lists) pick on their own server,
so nobody can check them afterwards. random.org's paid third-party draws are checkable but paid and sign-up only.

**What we built.** The check link carries the sorted entry list, deflated and base64url, after `#` (browsers never
send that part to a server), when the link stays under 7,000 characters (about 500 short names). Opening it fills the
list; one press of Draw gives the same winners. The fingerprint posted before the start block is still what proves
the list was not changed (`tools/raffle/src/share.js`). Opened links unpack to at most 5 MB and must be UTF-8, so a
crafted link cannot hang the page.

## Item 158: Secret Santa draw

**Real-world use.** Families, classes and offices draw names for a gift swap and want nobody (the organizer too) to
be able to fix who gets whom, and each person to learn only their own match. No wallet, no sign-up.

**What exists (checked 2026-12-10).** Secret Santa sites (Elfster, DrawNames and similar) draw on their own server and
need an email for every person; nobody can check the draw afterwards. Paper slips in a hat can't be checked either.

**What we built.** A Secret Santa card on the raffle page (`tools/raffle/src/santa.js`, `site/raffle/santa.js`). The
organizer types the names; the page makes a random 16-byte secret code and posts a fingerprint
(SHA-256 of `koinos-secret-santa v1`, the code and the sorted names) with a start block about a minute ahead. Once the
5 blocks from the start block are irreversible, everyone is shuffled with the raffle's unbiased WinFairly v1 number
stream (seeded from the fingerprint and those block ids) and each person gives to the next one in the circle: nobody
draws themselves. Each person's link holds only their own match, after `#` (never sent to a server), so without the
code nobody can work out the others. After the party the check link (names, code, start block) lets anyone see every
match and check it against the posted fingerprint and the blocks. Honest limit: the organizer's page can show every
link; the page keeps them folded and says to let someone who is not playing run the draw.

## Item 165: Bracket maker

**Real-world use.** A game night, a sports day, a school tournament or an office pool wants a knockout bracket where
nobody (the organizer too) picked who meets whom, and one link everyone can open to see the results so far.

**What exists (checked 2026-12-10).** Bracket sites (Challonge, Brackets Ninja and similar) seed on their own server
or let the organizer drag names around, and need an account to save; nobody can check the seeding afterwards.

**What we built.** A Bracket maker card on the raffle page (`tools/raffle/src/bracket.js`, `site/raffle/bracket.js`).
The organizer types the players and posts a fingerprint (SHA-256 of `koinos-bracket v1` and the sorted names) with a
start block about a minute ahead. Once the 5 blocks from the start block are irreversible, the players are shuffled
into seed order with the raffle's unbiased WinFairly v1 number stream (seeded from the fingerprint and those block
ids) and placed in the usual knockout layout (1 meets the last seed, 1 and 2 only in the final); when the count is
not a power of two the top seeds get the byes. Winners are ticked by hand; changing an earlier result clears the
later ones that came from it. The share link holds the players, the start block and the ticks after `#` (never sent
to a server), and anyone who opens it gets the same seeding again from the blocks. Honest limit: the ticks are
whatever the person sharing the link typed; only the seeding is checkable.
