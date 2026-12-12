# Classroom pack

## Item 167: Classroom pack

**Real-world use.** A teacher, a youth club or an evening class for adults wants a ready lesson on online money and
scams: what a wallet and a secret key are, the signs of a scam text, and why a fair draw is one anyone can check.
Children and grandparents are the people scam texts aim at most.

**What exists (checked 2026-12-10).** Banks, consumer groups and money-education charities publish free lessons on
money and scams, usually slides and worksheets. They talk about scams but let nobody try anything safely, and none
covers checkable draws. In the Koinos community there is no classroom material; docs.koinos.io is written for
developers. We link to our own book and tools rather than copy anyone's lessons.

**How it is built.** Three 40-minute lessons as fixed text in `tools/classroom-pack/src/classroom-pack.js`, shown on
`site/classroom-pack/` with a print button per lesson (printing hides the website around it and opens the answers)
and a "Copy as text" button for a school's own planner. Lesson 1 reads the picture book's first chapters with its
practice wallet; lesson 2 plays the scam text quiz as a team game; lesson 3 runs a giveaway draw and a bracket from
a future block. The book's real airdrop claims are left out on purpose. Tests check every tool a lesson opens is
live, every word is in the glossary, every chapter is in the book, and each plan adds up to its minutes.
