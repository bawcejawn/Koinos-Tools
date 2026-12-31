# Chain Pop

## Item 172: Chain Pop

**Real-world use.** Something to send to a friend who has never used Koinos: they tap the link and are playing.

**What exists (checked 2026-12-31).** One-tap chain reaction games are an old idea. We know of none in the Koinos community, and
none of our own games could be sent as a challenge on the same board. All code, drawings and sounds are our own.

**How it is built.** Three rounds, one tap each, about 30 seconds. The rules (`tools/chain-pop/src/chain-pop.js`) run in fixed steps with only
`+ - * /` and square roots, so a dare link needs just the board's name and a score. The parts that the other games share are in
`site/assets/dare.js` ([how to use them](../dare-games.md)). A random tap pops about half the dots in round 1 and nine in ten
in round 3, so everybody ends on a big one.
