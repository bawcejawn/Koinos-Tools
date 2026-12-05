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
