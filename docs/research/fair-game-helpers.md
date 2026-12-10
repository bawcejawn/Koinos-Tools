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

## Item 162: Game night helpers

**Real-world use.** Carl (2026-12-09) picked game night helpers from the outsider (non-crypto) list, as a mode of Fair
game helpers. Families and friends argue about who goes first, the teams and dice rolls; a phone app's random pick
can't be checked by anyone else at the table.

**What exists (checked 2026-12-09).** Many free coin, dice and team picker apps exist; each picks on one person's phone,
so nobody else can check it. Our raffle and fair dice already used future Koinos blocks.

**What we built.** A "Game night" box on the Fair game helpers page (`site/fair-game-helpers/game-night.js`,
`tools/fair-game-helpers/src/game-night.js`): flip a coin, roll dice, pick teams or whose turn. Start picks a block
about a minute ahead and makes a link for everyone at the table; each phone waits by itself until the block is final
and shows the same answer, with the block id as proof. Each kind uses its own game name ("Friday · teams"), so a coin
and the teams from the same block are independent. Teams are a fair order dealt one by one, so sizes differ by at
most one. No wallet; one public block is read.
