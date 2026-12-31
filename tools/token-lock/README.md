# Token lock

Lock tokens until a date, release them bit by bit (vesting), lock pool shares so liquidity can not be
pulled, and run staking pools that pay rewards. One open contract with no owner, whose code is locked
forever. Page: <https://koinos-tools.pages.dev/token-lock/>

## The rules (all in `contract/assembly/TokenLock.ts`)

| What | Rule |
| --- | --- |
| Owner | None. After `initialize`, `authorize` refuses everything but the contract's own calls, so the key of its address can never upload code or move tokens. |
| Deposits | Template /3: `create_lock`, `stake`, `fund_pool` and `fund_bonus` take the tokens from the calling wallet themselves (tokens with `approve` need an approve for the token lock in the same transaction; KOIN needs none). Only what really arrives counts: tokens already there (the upload's spare KOIN, a mistaken send) are owed to nobody and can never be booked (audit AB-030); tokens that keep a fee on transfers in are refused. Older builds (/1, /2) counted tokens sent first in the same transaction. |
| Locks | Unlock all at once, or linearly from start to end (vesting) with an optional cliff. Can not be cancelled or shortened. |
| Claim | Anyone can ask; the tokens only go to the lock's wallet. |
| Lock's wallet | Can hand the lock over, or keep an all-at-once lock locked longer. |
| Direct calls only | Every action in a person's name (make a lock, hand over, extend, start or fund a pool, change its admin, unstake) only from that wallet itself (or its own smart wallet), never through another contract: a wallet's signature counts for every contract in the transaction, so a dApp could otherwise act for it. `stake` comes from the staker's own wallet only (template /3 takes the tokens from it; in older builds this held only in pools with a lock time, because a stake restarts its lock). A smart wallet that lets a separate module contract act for it can not use these actions through that module. |
| Staking pools | Anyone starts one. Its admin adds rewards, paid evenly over 1 minute to 5 years, shared by stake. The admin can not take rewards or stakes back. While nobody stakes, the payout waits. |
| Pool options (template /2) | Fixed when the pool is made: a start date (up to 1 year ahead; you can stake before), an even or decaying payout (the rate halves 2 to 8 times over each funding, so early stakers get more; a new funding only after the last one ends), a lock time per stake (up to 1 year, counted from the wallet's own last stake), optional early exit (leave sooner but give up unclaimed rewards, and claim only after the lock; the call must say `accept_forfeit`), and a bonus reward token with its own even stream (`fund_bonus`, `claim_bonus`). Limits (minimum stake, most per wallet, most in all) can only loosen (`loosen_pool_limits`). Rewards given up by early leavers go into the running even payout, or wait for the admin's next funding. |
| Unstake | Never depends on the reward token (rewards are a separate claim). In a hard-locked pool, only after the lock time. |
| Trust | A copy is trusted only with proof of a clean start: `initialize` refuses an address holding data from earlier code and saves its own transaction; pages check that transaction on chain. Token allowances the address gave before set-up survive it and can never be cancelled: set-up refuses an account that ever sent a transaction or gave any (`tools/allowances/src/sealed.js`), the page shows DANGER for a copy that has some, and deposits are refused when the lock's address has an allowance on that token. Once the set-up is proven, only the address's history up to the set-up transaction is read (oldest first), so later activity can not make the check incomplete. |
| Older builds | Template /2 is build 3 (`579fad31…`). Build 2 (`8a2f7ef1…`, template /1, no pool options) is still fully supported. The first build (`ce22fddd…`) is still recognized, with a warning: in it, actions in a person's name also passed for another contract inside a transaction the wallet signed. Newer template /3 builds (`cb1c9937…` is the newest) share rewards rightly at every total staked; the pages keep pools on older ones under a safe total. Set-up always uses the newest build. |
| Tax tokens | A payout counts only when the balance falls by exactly the amount. A launch token whose owner marks a contract wallet as a pool makes payouts to it fail (hand the lock to a plain wallet); if the token lock itself is marked, payouts arrive minus the buy tax. |
| Limits | Lock end at most 100 years ahead; total rewards added to one pool at most 2^64 - 1 base units. |

## Files

- `contract/messages.js`: the one source of messages and methods. `node scripts/contract-codegen.js tools/token-lock/contract`
  writes `assembly/index.ts`, `assembly/proto.ts`, `token-lock.proto`, `token-lock-abi.json` and `src/abi.js`
  (a test checks they are up to date).
- `contract/wasm.sha256`: fingerprint of the build. `npm run build:token-lock-contract` must reproduce it.
- `src/lock.js`: set up, read, and build and send every action (browser and Node.js; signs only in the wallet).
- `test/`: fast tests (`npm test`). `e2e/`: the real thing on a local chain (`npm run test:token-lock`, needs Docker).

## Changing the contract

1. Edit `contract/messages.js` and/or `contract/assembly/TokenLock.ts`; run the generator.
2. `npm run build:token-lock-contract`, then put the new SHA-256 in `contract/wasm.sha256` and add it to
   `TEMPLATE_CODE` in `src/lock.js` (keep the old ones once anything is set up on mainnet).
3. `npm test` and `npm run test:token-lock`; an independent review before merge.
