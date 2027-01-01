# Dot Domino

## Item 172: Dot Domino

**Real-world use.** Something to send to a friend who has never used Koinos: they tap the link and are playing.

**What exists (checked 2026-12-31).** One-tap chain reaction games are an old idea, and another tap game is already called Chain Pop
(our first working name), so ours is Dot Domino (Carl, 2026-12-31). We know of none in the Koinos community, and
none of our own games could be sent as a challenge on the same board. All code, drawings and sounds are our own.

**How it is built.** Three rounds, one tap each, about 30 seconds. The rules (`tools/dot-domino/src/dot-domino.js`) run in fixed steps with only
`+ - * /` and square roots, so a dare link needs just the board's name and the three taps: the friend's phone
plays them again to get the score, race it live and show it. The parts that the other games share are in
`site/assets/dare.js` ([how to use them](../dare-games.md)). In 400 made-up games a random tap popped about half the dots in round 1 and nine in
ten in round 3, so nearly everybody ends on a big one; tapping where it is crowded mostly saves you from a bad game. Popping every
dot of a round stays rare.
