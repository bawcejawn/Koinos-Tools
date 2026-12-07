# Handoff for the next coding session

Written 2026-12-07. Carl merges pull requests himself. Do not merge. Do not push to `main`. Do not force-push.
Do not deploy to mainnet. Do not ask for or store a key, seed phrase, or password.

## Who does what

Three agents share this repo. Do not redo another agent's work.

- **This agent:** UX review fixes 1 to 30 (except 3 and 5, already opened), Connect Button Kit idea 78, the must-have template, paths and orphans, phone fixes, Part C, non-game Top 15 (#41, #37, #45, #26, #32, #83, #36), the 30-day plan's non-game items, and a final polish pass.
- **Another agent:** all games (ideas 76, 77, 22, 1, 4, 11, 6, 10, 9). Do not build games.
- **Another agent:** Part B upgrades. Do not rebuild those upgrades. If a UX fix is the same change, check `main` first and skip it if it already landed.
- **Carl:** the picture book. Do not edit `site/book/` or open a book pull request.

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

1. https://github.com/bawcejawn/Koinos-Tools/pull/139 Chain memory crash (UX fix 3). Ready after CI is green.
2. https://github.com/bawcejawn/Koinos-Tools/pull/140 Stray word null (UX fix 5). Ready after CI is green.
3. https://github.com/bawcejawn/Koinos-Tools/pull/141 on `cursor/kondor-connect-timeout-ade6`. Connect Kondor timeout, Cancel, and install link (UX fix 4 and idea 78). Ready after CI is green. `npm test` passed (0 fail). Wallet connect and the missing-Kondor browser tests passed. WalletConnect and Koin Vault are not included.

## In progress

This branch `cursor/not-live-banners-ade6` is UX fixes 1 and 2. Home "Pay someone, or get paid" goes to Pay me links. Escrow, airdrop claims, the claim option, and gift links say not live before the tool. No deploy. The pull request link goes here when it is opened.

Next after that: UX fix 6, Split the bill rejects a bad amount after the colon.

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

## Questions for Carl

No answer needed before the next pull request.

- Tip name: `donate.koinos` in `site/tools.json` is still empty. The home support block will point at the Tip jar until you set a name.
- Path 7 will point at Pay me links until you deploy escrow yourself.
- Real claims in the book: not this agent's job anymore.
