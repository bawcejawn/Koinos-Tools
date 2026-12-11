# Holder snapshot at a block

## Item 88: Holder snapshot at a block (part of token holders)

**Real-world use.** Airdrops and votes "for everyone who held X on day Y". Without a snapshot at a fixed block,
people buy right after the announcement and sell after the snapshot, and projects can't prove who qualified.

**What exists (checked 2026-12-11).** Koinos nodes answer `balance_of` only for now; there is no "balance at block"
call. KoinosScan shows current holders. Koin Crew's airdrop tool and our own airdrop page use current holders.
No open tool on docs.koinos.io/resources, npm or the GitHub `koinos` topic makes a past snapshot.

**How it is built.** Replay, not guesses: the token's own history (`account_history`) holds every transfer, mint
and burn event it ever sent. A binary search over the history finds the last entry at or before the block (block
entries carry their height; a transaction's height takes two reads). Then the entries up to it are read oldest
first, 500 a call, and each event's amounts are added up (reverted transactions skipped). Negative balances or
events it can't read stop it with a plain error, and when nothing happened after the block the largest balances are
checked against `balance_of`. The output is our open `koinos-token-holders/1` file with `atBlock`, plus a CSV.
Big tokens are run by hand on your own node (`--at-block`), carrying on after a stop; the page does tokens with up to
20,000 history entries.
