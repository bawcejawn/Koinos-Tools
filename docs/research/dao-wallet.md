# DAO wallet

## Item 171: DAO wallet

**Real-world use.** A community (a token's holders, a club, a project) keeps shared money in a wallet nobody holds
a key to. Anyone asks for one payment (what for, which token, to whom, how much); holders vote by locking the
community's token; a passed vote, after a waiting time, is paid by anyone pressing Pay. Carl asked for it on
2026-12-22 ("yes build it"), after the shared DAO voting tool (item 40), whose results are advice only.

**What exists (checked 2026-12-22).**
- The Koinos Fund (system contract, live): pays projects from new KOIN, voted on by block producers. It is for the
  whole chain, not for a community's own token or treasury. We link to it from This week on Koinos.
- Koinos governance (system contract, docs.koinos.io/overview/governance, "The World's Simplest DAO" on the Koinos
  blog): producers vote on chain upgrades. No treasury of its own.
- Koinos Garden's litepaper describes a treasury for its own project, not a contract others can reuse.
- Koinos Tools' shared DAO (item 40) records votes only; nothing on npm or under the GitHub topic `koinos` offers a
  sealed, reusable treasury that pays a passed vote. So we build it, reusing our own DAO's voting parts (from the A
  Few Pools votes contract, MIT for Koinos Tools) and the Mana Station's checked-address code.

**How it is built.** One contract per community (`tools/dao-wallet/contract`, template `koinos-tools-dao-wallet/1`),
uploaded from a new account with all three `authorizes_*` switches on and `initialize` (the rules) in the same
transaction (the set-up proof, AB-125). The rules can never change and there is no owner. Its protections, most
from an early attacker's read by the audit thread (2026-12-22): votes count locked tokens; a vote or withdrawal in the
last hour that flips the result moves the end (at most 72 hours); after a passed vote every locked token stays locked
through the waiting time and holders may still vote no (such a NO stays locked for the waiting time again, so
borrowed tokens can't veto and leave), and Pay checks the result again; a vote that can no longer pass frees its
tokens at the end; locked tokens can't be taken back in the last hour of a vote; the proposer locks a bond (required);
one payment is capped by a share of the treasury and payments of a token in any 30 days (rolling, one record per
day dated the end of that day, so at most 31 records) by another; the
treasury never counts tokens locked for votes, the token must move exactly the amount, and after a payment the
wallet must still hold every locked vote token; every action takes the per-transaction busy lock first. The page
(`site/dao-wallet`) uses `src/dao-wallet.js` and the escrow's checked send pipeline. Mainnet stays off
(`MAINNET_READY = false`) until the contract passed its audits and Carl says so.

**Independent review (2026-12-22).** Nothing critical or high. Fixed: a NO cast in the waiting time could unlock
seconds later (cheap veto with borrowed tokens); proposal_threshold 0 allowed unlimited asks; rejected votes kept
tokens locked through the waiting time; a free vote-then-withdraw loop could stretch a vote 72 hours; dust payments
could fill the 30-day list; the set-up form missed turnout 0; a fake pay token could look real (its address now shows);
the vote token's checksum. Left: the form does not compare the bond or turnout with the token's supply.

**Known limits, said on the page.** A token whose owner can mint or move balances can pass any vote; caps below
100% mean the last tokens leave only in ever smaller payments (on purpose); the set-up KOIN stays on the new account
(the "main wallet pays" set-up, PR 313, can be added once it is on main).
