# Koinos trivia daily

## Item 120: Koinos trivia daily

**Real-world use.** A beginner learns one Koinos habit a day (Mana, VHP, approvals, look-alike tokens) in about a
minute, and shares a score like a daily word game, which brings friends to the site.

**What exists (checked 2026-12-08).** General crypto quizzes exist (exchange "learn and earn" quizzes, trivia
sites), but none about Koinos: nothing on docs.koinos.io/resources, npm or the GitHub topic `koinos`. Nothing
to build on or copy.

**How it is built.** Facts are built in, each with a source file in this repo or a public page, and a test checks
every source exists, so a question can't drift from what the site teaches. The daily set comes from the UTC date
with the same seeded random source as Spot the fake, so it needs no server and no node. Saving a score on chain
waits for the game kit (item 112).
