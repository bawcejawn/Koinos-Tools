# Producer report cards

## Item 98: Producer report cards

**Real-world use.** Someone burning KOIN into a pool (like Fogata) or running a producer wants to know: is it making
the blocks it should, and has it been steady? Today they count blocks on an explorer by hand.

**What exists (checked 2026-12-11).** The health board (item 16) already listed producers with blocks and share of the
last blocks. The burn and block reward calculator reads each producer's VHP. Fogata (Koinos Box) pools show their own
stats inside their app. Nothing compared a producer's blocks with its VHP, or kept two weeks of it.

**How it is built.**
- An upgrade of the health board, on its page: one report card per producer and burn pool.
- Koinos has no fixed producer schedule (proof of burn): each block goes to a producer by chance, weighted by VHP. So
  a card never says "missed blocks". It works out the blocks its VHP suggests (its share of the VHP of everyone on the
  cards, times the blocks read) and says "fewer blocks than its VHP suggests" only when the gap is more than 2.5 times
  the square root of that number (normal luck). Under 5 expected blocks it says "too few blocks to tell".
- VHP: one read-only `balance_of` per producer, on mainnet only, with the burn rewards tool's reads. If any read fails,
  no card shows expected numbers (a guess would be unfair).
- Two weeks: each scheduled check now keeps `{ producer: blocks }` for the busiest 60 producers in
  `data/history.json`; a card says in how many checks it was making blocks.
- Names: `site/health-board/producers.json` (`npm run producer-names`, no network) names every Fogata pool and other
  KOIN staking pool from the contract audit's code fingerprints, plus hand-checked names (the Knode Games pool,
  1Mpmf2…T1sr, from Carl on 2026-12-11).
