# A Few Pools pieces: polls, stakes, pool shares, known contracts, price, swap links, pool depth

What already exists for each piece Carl asked to bring over from A Few Pools (2026-12-06), what we reuse,
and why each is built the way it is. Each item gets its section in the pull request that builds it.

Licensing (Carl, 2026-12-06): A Few Pools is all rights reserved. Code is copied only from parts Carl has
released under MIT in writing; everything else is rebuilt from a description or links to afewpools.com.
Nothing from its trading bot, its keys or its audit is used.

## Item 45: Community polls

**What exists.** Carl's A Few Pools Roadmap votes contract (`contracts/votes`, read at commit fc92024): one
thumbs up or down per wallet on each "Coming next" item of the A Few Pools roadmap page, with an optional
token-weighted mode, a rule that locks at the first vote, a public recount and a two-key upgrade. It serves one
site and one owner. Julián González's [gov-poll](https://github.com/joticajulian/gov-poll) (MIT, 2023) is a poll
for chain governance weighted by block producers' VHP, a different audience. Our [DAO voting](../../tools/dao-voting/)
is a binding vote with locked tokens. Nothing lets any community run free one-wallet polls of its own.

**What we reuse.** The design of the A Few Pools votes contract, rebuilt as our own code: the two modes, the rule
fixed at the first vote, recount by anyone, the two-step owner hand-over and the two-key upgrade (owner
announcement, then one upload within 24 hours paid by the owner and signed by the contract's own key). The
check that `initialize` is signed by the contract key is the part Carl released under MIT for Koinos Tools
(2026-12-05). The direct-call check and the reentrancy lock come from our DAO voting contract.

**Design, and why.**

- One contract per community, like DAO voting, so each community owns its poll and nobody else can add to it.
  The owner can be a 2-of-3 multisig: owner actions accept a direct call or the owner's own smart wallet.
- Questions are numbered (1, 2, 3...) with the text stored on chain, so the page can list them and links can
  point at one (`?item=3`); A Few Pools used short ids because its page held the text.
- Free: no fee, no tokens held. A vote costs only Mana. A wallet can change or take back its vote any time.
- Token-weighted questions (mode 1) are advisory: the balance is read when the wallet votes, tokens can move
  afterwards, and anyone can recount a voter. A binding token vote is DAO voting; the page says which is which.
  A token runs its own code inside the voter's transaction, so on mainnet a token off the verified list needs a
  ticked risk box, as on every other page.
- Upgrades need two keys so a single stolen key can't change the code, and the page warns everyone while an
  upload window is open. The page only accepts poll code whose fingerprint this repo published, so a poll whose
  code changed is refused until that build is published here.
