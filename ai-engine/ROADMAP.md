# Roadmap — finish and launch

This builds on the 7 Dec 2026 handoff (77 items, 8 phases, plus a 100-idea appendix). That plan is not copied here. The live list is the README table and `site/tools.json`. On 2026-12-12 Carl removed every item that was not built yet and emptied `buildOrder`. Launch means the 94 live tools do what their pages say, the front door is honest, and Carl has chosen what still needs his signature on mainnet.

## Where the 7 Dec phases stand (2026-12-14)

**Phase 1, fix what was broken.** Much of it landed later, from other branches, after the cursor pull requests were closed without merge. Chain memory's blank fingerprint, the stray "null" text, the Kondor timeout, the wallet health score, the portfolio savings goal, the free-entry raffle and the bad split-bill amount are on `main`. Still open: the 94 vs 85 count, the missing Play button, the tall phone home, a full check of "not on mainnet" banners, and the phone table and button pass. Escrow on this site is still the older mainnet build; the home page sends people to A Few Pools for a real deal. Airdrop "let people claim" is still not live. See tasks T1–T6.

**Phase 2, shared building blocks.** Live: Connect button kit (109), Game kit (112), Fair game helpers (111), Mana budget helper (110).

**Phase 3, highest-value tools.** Live: Why won't it send? (113), I think I got hacked (114), Weekly challenge (117). Removed by Carl before they were built: Share cards (115), Koinos morning page (116), Koinos Wrapped (118). Do not rebuild those unless he asks.

**Phase 4, games.** Live on the Play group: Spot the fake, Trivia daily, Koin clicker, Streak garden, Boss raid, Word of the block, Chain scavenger hunt, plus Weekly challenge and Easter egg hunt. The Wall was skipped on Carl's call and was never a roadmap row to revive. Game night and the scam-text quiz shipped as upgrades, not new hub games.

**Phase 5, 25 upgrades.** Many shipped (sample-style tries, journeys, spam filter, supporters wall, referral tags, and others in the README from item 126 on). Others were removed on 2026-12-12 (network health light, token compare, unlock calendar, and the rest of the "removed" rows). Do not turn a removed row back on to "finish" this phase.

**Phase 6, one connected platform.** Journeys are live as an upgrade to the guided tour (`site/site-tour/`, `tools/site-tour/src/journeys.js`). A Koinos Passport, points and house badges were not built. The daily loop that needed the morning page and share cards stopped when those items were removed. Cross-links to A Few Pools (`ref=tools`) and the Knode Games card on the home page are in place.

**Phase 7, polish.** Not done. Task T12.

**Phase 8, the other 100 ideas.** Parked. `buildOrder` is empty. Pick from the appendix only when Carl names one idea.

## Phases from here

### Phase A — Front door (T1, T2, T3, T4)

Make the counts honest, add Play, shorten the phone home, fix the README group sentence. Small pull requests. This is what a new visitor hits.

### Phase B — Trust check (T5, T6)

Confirm the December bugs that are already fixed. Fix only what is still wrong. Re-check phone tables and copy buttons.

### Phase C — Carl's mainnet choices (T7, T8, T9)

Pocket Signer status, the book left as he left it, and uploads he does himself. The agent writes steps. Carl signs. Nothing in this phase is an agent deploy.

### Phase D — The site stays fresh (T10, T11)

Sponsor spots and partner links are built. Carl promotes them if he wants. Chain data refreshes on his PC, not on GitHub.

### Phase E — Launch polish (T12)

Walk every page. After that, "done" for this wave is the list in `ai-engine/PROJECT-BRIEF.md`. New ideas start as a new `planned` row at the end of `site/tools.json`, one pull request each, using `npm run new-tool` when the kit fits. Do not insert numbers in the middle.

## Money notes (13 Dec 2026), without new code

The money note's top step for this site was: sell the sponsor spots and partner links that already exist, and fix 94 vs 85 plus the Play button. Those two fixes are Phase A. The rest of that note (classroom kit for sale, consulting, courses, merch, paid data feeds, Knode Games and A Few Pools ideas) waits for a yes from Carl. The site promise is no ad networks. A paid placement stays labelled Sponsored, and paying never changes a grade.

## What launch does not include

A new chain, a new CI system, a move off Cloudflare Pages, or an AI session that publishes `main`.
