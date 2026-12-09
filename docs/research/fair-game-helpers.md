# Fair game helpers

## Item 111: Fair game helpers

**Real-world use.** Game makers on Koinos (dice, rock-paper-scissors, card draws, raffles inside games) need moves
nobody can peek at and random numbers nobody can pick, so players don't have to trust the maker.

**What exists (checked 2026-12-08).** Koinos has no on-chain random number service. Our raffle (item from WinFairly
v1's public draw spec) picks winners from future block ids; WinFairly does the same for giveaways. Commit-and-reveal
is a well-known pattern (Ethereum games use it), but no Koinos library offered it. Nothing on npm or the GitHub topic
`koinos` covered both.

**How it is built.** Reuses the raffle's SHA-256 and bias-free number stream (no second copy), with its own spec lines
(`koinos-fair-move v1`, `koinos-fair-pick v1`) so these numbers never collide with a raffle draw. A block is used only
once irreversible, and a pick must be at least 20 blocks ahead. On-chain use (a contract that checks reveals and reads
the block) comes with the game kit (item 112).
