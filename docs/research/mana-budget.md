# Mana budget helper

## Item 110: Mana budget helper

**Real-world use.** Game and app makers show players "You can make 41 more moves now, 1 more every 3 min" before a
move fails with "not enough Mana". Our own games (game kit, item 112) use it.

**What exists (checked 2026-12-08).** koilib and koinos-sdk-as give the raw `chain.get_account_rc` and no budget
math. docs.koinos.io explains Mana regeneration. Our Mana calculator shows the numbers to a person. Nothing on npm or
the GitHub topic `koinos` gives an app a ready "actions left / wait for the next" answer.

**How it is built.** A thin layer on the Mana calculator's tested math (no second copy of the rules) and the kit's
read-only client (KOIN `balance_of` and `chain.get_account_rc`, two reads). `budgetFrom` works with no reads so apps
that already hold the numbers don't read twice. The wait for the next action is solved exactly from the linear refill.
