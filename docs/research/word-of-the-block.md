# Word of the block

## Item 124: Word of the block

**Real-world use.** A daily word game (the Wordle idea, which is a public game mechanic) is a small habit that brings
people back every day; here it also shows, without a word of theory, that a block id is fair dice nobody can predict.

**What exists (checked 2026-12-09).** No word game on Koinos was found in the official repos, docs.koinos.io/resources,
npm or the GitHub topic `koinos`. The block-as-dice idea is the same one our raffle uses. No code, word list or design was
copied: the colours rule is written from scratch and the word list is our own.

**How it is built.** The roadmap line says the answer is "locked on chain the day before". Storing it in a contract
would need someone to choose it (and keep it secret), so instead the last block of the day before picks it: nobody knows
a block's id before it is made, and once irreversible it never changes. The page finds that block by reading blocks around
midnight UTC (about 15 to 25 reads) and waits for irreversibility (a few minutes). "Posting your result keeps your streak"
is done in the browser for now (a share line with squares, and the streak saved locally); saving it on chain can use the
game kit's check-ins once a game kit contract is on mainnet.
