# Boss raid

## Item 123: Boss raid

**Real-world use.** A daily reason to come back and make one small, safe transaction: no tokens move, only a little
Mana. Community bosses are a well-known game idea (world bosses in online games); here the shared health bar lives on
chain, so everyone sees the same fight.

**What exists (checked 2026-12-09).** No community boss or raid game on Koinos was found in the official repos,
docs.koinos.io/resources, npm or the GitHub topic `koinos`. It reuses our own pieces: the game kit's sealed set-up signed
by the contract key and its direct-call check (tools/game-kit), and the escrow's checked sending (tools/escrow). No code
was copied from anywhere.

**How it is built.** One sealed contract per raid with no owner, so nobody can change the rules after set-up. The damage
comes from the ids of the aim's block and the block right after it, the wallet and the UTC day, so a player cannot pick it by changing their
transaction, and anyone can recompute it from the hit event (`rollDamage`). The independent review found that code
running in the same transaction can see that block id too, work out the roll and fail the transaction to try again next
block (a second operation, a smart wallet's authorize, a calling or paying contract). A contract can only
read the id of its own block and the one before it. So a hit must be the only operation, from a plain wallet
that pays for itself, with no other payee, called directly, and with a Mana limit of at least the raid's `min_rc`
(so a limit that only the cheaper outcomes fit in can't undo the others). A later review (December 2026)
showed that a separate transaction just before the hit could still make a low hit fail, to try again in the next block. Build
`/4` fixes each aim to one roll, set by the block right after it, and makes any later hit a fixed glancing blow (a
quarter of the biggest hit), so trying again brings nothing. The first plan gave the slayer a game kit
badge; that would make the raid call another contract and need an owner, so the slayer is recorded in the raid itself
(round record and the player's `slain` count) instead. Limits are stated on the page: many wallets per person, and block
producers choosing blocks.
