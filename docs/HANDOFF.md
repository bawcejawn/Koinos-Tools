# Handoff for the next coding session

Written 2026-12-07. Carl merges pull requests himself. Do not merge. Do not push to `main`. Do not force-push.
Do not deploy to mainnet. Do not ask for or store a key, seed phrase, or password.

## Who does what

Three agents share this repo. Do not redo another agent's work.

- **This agent:** UX review fixes 1 to 30 (except 3 and 5, already opened), Connect Button Kit idea 78, the must-have template, paths and orphans, phone fixes, Part C, non-game Top 15 (#41, #37, #45, #26, #32, #83, #36), the 30-day plan's non-game items, and a final polish pass.
- **Another agent:** all games (ideas 76, 77, 22, 1, 4, 11, 6, 10, 9). Do not build games.
- **Another agent:** Part B upgrades. Do not rebuild those upgrades. If a UX fix is the same change, check `main` first and skip it if it already landed.
- **This agent also:** the picture book improvements in the Dec 7 review. Do not change FLOUR's claim list or the book's FLOUR lessons. That choice is an open question below.

A local branch `cursor/flour-lessons-match-chain-ade6` was created and then dropped. It has no commits of its own and was never pushed. Leave it. Do not push it.

## Repo rules (short)

Full rules are in `CLAUDE.md`.

- `npm test` before each pull request. Browser tests are `npm run test:<id>` and are not part of `npm test`.
- New tools: `npm run new-tool`. Then `node scripts/site-map.js` if `site/tools.json` changes.
- No inline scripts. Keep the Content Security Policy. Chain text goes in with `textContent`.
- Pages must not give koilib an ABI from the chain or from a person.
- Signing stays in the person's wallet. Show who pays and the Mana before any signature.
- Branch names: `cursor/<short-name>-ade6`. One feature per branch. Pull `main` often.

## How to run the tests

```sh
npm test
node --test tests/wallet-bar.test.js
npm run test:wallet-connect
npm run serve
```

## Pull requests opened

Merge order so far: 139, then 140, then the Kondor pull request on this branch. They do not depend on each other. If `docs/HANDOFF.md` conflicts, keep the newest copy.

1. https://github.com/bawcejawn/Koinos-Tools/pull/139 Chain memory crash (UX fix 3). CI green (70 checks).
2. https://github.com/bawcejawn/Koinos-Tools/pull/140 Stray word null (UX fix 5). CI green (70 checks) on `1c47d6d`.
3. https://github.com/bawcejawn/Koinos-Tools/pull/141 on `cursor/kondor-connect-timeout-ade6`. Connect Kondor timeout, Cancel, and install link (UX fix 4 and idea 78). CI is not green: the missing-Kondor test passed, then "one wallet connection for the whole site" failed with `ENOTEMPTY` while deleting `site/lib` (a file race, not the timeout). The multisig browser step timed out with an empty setup line. Look at those two before merging. WalletConnect and Koin Vault are not included.
4. https://github.com/bawcejawn/Koinos-Tools/pull/142 Not-live banners and the home pay path (UX fixes 1 and 2).
5. https://github.com/bawcejawn/Koinos-Tools/pull/144 Split the bill rejects a bad amount (UX fix 6).
6. https://github.com/bawcejawn/Koinos-Tools/pull/146 Book: one wallet bar and a shorter phone header (book review 5 and 6).
7. https://github.com/bawcejawn/Koinos-Tools/pull/148 Book: shuffle quiz answers and show a hint (book review 7).
8. https://github.com/bawcejawn/Koinos-Tools/pull/149 Book: the swap link no longer opens KOIN to UP (book review 10, link only).
9. https://github.com/bawcejawn/Koinos-Tools/pull/150 Docs: FLOUR and the Mana sponsor are set up (book review 14).
10. https://github.com/bawcejawn/Koinos-Tools/pull/160 Book: practice coins are called practice bun and practice flour (book review 4, the rename only).

## In progress

https://github.com/bawcejawn/Koinos-Tools/pull/160 renames the practice coins to practice bun and practice flour. Saved ids stay BUN and FLOUR. Ready after CI is green.

https://github.com/bawcejawn/Koinos-Tools/pull/150 updates the readiness doc. FLOUR and the sponsor are set up and funded. Ready after CI is green.

https://github.com/bawcejawn/Koinos-Tools/pull/149 is the swap link. It opens the A Few Pools swap page with no pair. No pool was created. Ready after CI is green.

https://github.com/bawcejawn/Koinos-Tools/pull/148 shuffles the quiz answers and shows a hint. Ready after CI is green.

https://github.com/bawcejawn/Koinos-Tools/pull/146 is the one wallet bar and shorter phone header. Ready after CI is green.

Next book tasks: bigger tap targets, a shorter Coming soon page, and the book-setup guide. After those, off-by-default real BUN claims. Practice coins are renamed on this branch (the reader sees practice bun and practice flour; saved ids stay BUN and FLOUR). Show who pays and the estimated Mana. Never sign or send. The pull request must say Carl does one real test claim first, because the sponsor cap is 1.0 Mana and many mainnet transactions use about 1.1. FLOUR stays practice-only. Tools still to do: token launch field checks (UX fix 7), then fix 9.

## Next, in order

1. UX fix 1: point home path "Trade with someone" at Pay me links (and Swap links). Escrow page: big A Few Pools button, remove the sentence "On mainnet, Carl does it once". Do not deploy. `site/index.html`, `site/escrow/`.
2. UX fix 2: "not live yet" banner at the top of Airdrop claims, on the airdrop "let people claim" choice, and on gift links. Untick the 0.2 KOIN box by default. Do not deploy.
3. UX fix 6: Split the bill rejects a bad amount after the colon (`Bad: abc`, `Neg: -5`).
4. UX fix 7: Token launch checks each field as it is typed, and shows about how much KOIN (Mana) is needed. A contract upload is about 36 Mana.
5. UX fix 9: Mana calculator "Measure again" must not wipe the cost table. Transaction explainer examples must not switch the network to "Do not read the chain".
6. UX fixes 8, 10, 11, 12, then trust (13 to 17), paths and orphans (18 to 21), phone (22 to 25), polish (26 to 30).
7. Must-have template gaps while touching each page: sample button, plain errors, next step, 390px.
8. Part C: onboarding link, journeys ("Step 2 of 5"), a read-only passport, share-by-default. No tracking script. Points are not money.
9. Non-game Top 15 and 30-day items: #41 Why won't it send, #37 Share cards, #45 I think I got hacked, #26 Morning page, #32 Weekly challenge, #83 Mana budget helper, #36 Koinos Wrapped, #40 Group chat recipe, #86 one-page sponsor offer (do not email anyone).

## Couldn't build

- The Wall (idea 2). Skipped. Games are another agent's job.
- Story book FLOUR lessons. Carl is doing the book. No book pull request.
- WalletConnect in the connect kit. It needs a project id and a remote script.
- Koin Vault as a second connect button. No safe pattern in this repo yet. Kondor remains the Koinos wallet.
- Mainnet deploys. Pages may say "not live yet". Carl deploys.

## Book (added back)

Carl asked for the book improvements in the Dec 7 review. Do them in small pull requests. Do not change FLOUR's claim list or the book's FLOUR lessons.

Open question for Carl: FLOUR on chain has the same 7 claims as BUN (welcome 100, holders 50, and the five chapter bonuses). The book still teaches market 20 and bonus-market 2, which are not on the sealed contract. A sealed token cannot be edited. Carl chooses: change the book to the 7 claims, or re-launch FLOUR with the market list. Until then FLOUR stays practice-only.

Book tasks that are allowed now:
- One wallet bar and a shorter phone header (this branch).
- Shuffle quiz answers and hint on a wrong answer (this branch).
- Fix the A Few Pools swap link (it pointed at KOIN to UP). This branch. Do not create a pool on mainnet.
- Update docs/mainnet-readiness.md: FLOUR and the sponsor are set up (this branch).
- Rename practice coins so they are not the same words as real BUN and FLOUR.
- Sponsored BUN claims behind an off-by-default "real coins" choice. Practice stays the default. Show who pays and the estimated Mana before any signature. Never sign or send. Say in the pull request that Carl must do one real test claim first, because the sponsor cap is 1.0 Mana and many mainnet transactions use about 1.1.
- Other review items that do not depend on the FLOUR decision: bigger tap targets, shorter Coming soon page, book-setup guide and Mana defaults.

## Questions for Carl

- FLOUR claims: keep the sealed 7 (same as BUN) and change the book later, or re-launch FLOUR with market 20 and bonus-market 2? Nothing is changed until you say.
- Tip name: `donate.koinos` is still empty.
- Path 7 points at Pay me links until you deploy escrow.
