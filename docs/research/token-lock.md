# Token lock: locks, vesting, liquidity locks and staking rewards

Research note, 2026-12-05, for roadmap item 37. Carl asked for a "token lock (staking pool with rewards
and vesting)" after the launch-a-token template. A liquidity lock (locking pool shares) belongs in it
too: it is the same thing as a plain lock, for the pool's share token.

## Item 37: Token lock (vesting, staking rewards and liquidity lock)

### What already exists

- **Koinos Box contracts** (`@koinosbox/contracts` 3.0.0, MIT): token, NFT, nicknames, mana sharer,
  smart wallets. No lock, vesting or staking-rewards contract.
- **Koinos system contracts** ([koinos/koinos-system-contracts](https://github.com/koinos/koinos-system-contracts)):
  KOIN, VHP, governance, proof of burn. Burning KOIN for VHP is the chain's own "staking", for block
  producers; it is not a pool that pays a project's token (see our burn and block reward calculator).
- **Other chains**: the usual tools are a token locker (Unicrypt/Team Finance style, also used to lock
  pool shares), linear vesting with a cliff (OpenZeppelin VestingWallet style), and a staking-rewards
  contract (Synthetix StakingRewards style: rewards paid evenly over a period, shared by stake).
- No Koinos tool found that does any of these without code.

### Design decisions

- **One contract, no owner, code locked forever.** It is uploaded with all three "authorizes"
  switches on; after `initialize`, `authorize` refuses everything except the contract's own calls.
  So the key of the address it lives at can never upload new code or move what it holds. Anyone can
  set up their own copy from the page, or everyone can share one.
- **Deposits are taken by the contract** (template /3, audit AB-030): `create_lock`, `stake`,
  `fund_pool` and `fund_bonus` call the token's `transfer` from the calling wallet and count only the
  measured rise in the token lock's balance. Tokens with `approve` need an approve for the token lock in
  the same transaction (the page adds it); KOIN needs none, because the wallet's signature authorizes it.
  Templates /1 and /2 instead counted whatever sat above `held`, so the upload's spare KOIN or a mistaken
  send could be booked by the next deposit.
- **Locks** unlock all at once or bit by bit (linear vesting) between a start and an end date, with an
  optional cliff. They can not be cancelled or shortened. The receiving wallet can hand a lock over,
  or keep an all-at-once lock locked longer (useful for liquidity locks). Anyone can press Claim; the
  tokens only go to the receiving wallet. Locks are listed by token, so anyone can check how much of
  a token or pool share is locked, and until when.
- **Staking pools**: anyone can start one (stake token, reward token). Its admin adds rewards that are
  paid out evenly over 1 minute to 5 years, shared by what each wallet stakes (reward-per-staked-unit
  counter, 10^18 scale, 128-bit math). The admin can not take rewards or stakes back. While nobody
  stakes, the payout clock waits, so no reward is stranded. Taking a stake back never depends on the
  reward token (rewards are a separate claim), so a broken reward token can not trap a stake.
- **Limits**: lock end at most 100 years ahead; total rewards ever added to one pool at most 2^64 - 1
  base units, which keeps every 128-bit product in range.

- **After the independent review** (PR 57): a copy can only be trusted with proof of a clean start.
  Code uploaded to the address before the template could have written fake records (a fake stake that
  would drain real deposits, or fake "liquidity locked" entries). So `initialize` refuses unless every
  storage space is empty and saves its own transaction id and block; the page finds that transaction
  on the chain and checks it (this code, this address, all switches on, not reverted) before it shows or
  sends anything. Also: new rewards can never slow a running payout; a vesting start can not be in the
  past; payouts count only when the contract's balance really fell; no method that changes anything can
  be re-entered by a token's code; the page never bundles taking a stake back with collecting rewards;
  and it warns when a launch token taxes transfers to and from the token lock.

### Template ideas still open

NFT collection, claim page (airdrop claim instead of push), fair sale; escrow, DAO voting and raffle
are being built in their own threads.
