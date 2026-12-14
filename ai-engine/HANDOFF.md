# Handoff — Koinos Tools

**Last updated:** 2026-12-14 · **By:** Cursor agent (takeover kit only)

## Session note

## Done

- Read the repo at `c716484` (merge of pull request 270, 2026-12-13). Added this AI engine kit. No app or contract code was changed. The book was not touched.

## Next 3 tasks

1. T1 in `ai-engine/TASKS.md`: make the hub's 94 and 85 counts agree.
2. T2: add a "Play a game" button on the home page.
3. T3: shorten the top of the home page on a phone.

## Decisions

- This kit lives in `ai-engine/` plus the root files the tools look for. The public security policy stays in root `SECURITY.md`.
- Carl still merges, deploys and owns the book. See `ai-engine/DECISIONS.md`.

## Open questions

- Carl: upload the remaining contracts, or keep those pages practice-only? See `ai-engine/PROJECT-BRIEF.md`.

## Test status

- `npm test` passed on 2026-12-14 for this docs-only change: 3962 pass, 0 fail, 13 skipped. That includes the secret scan and the Markdown link check. Chain tests (`*.e2e.js`) are not part of `npm test`.

## What this repo is

Koinos Tools is the code for https://koinos-tools.pages.dev/: free, open-source browser tools for Koinos. Pages do not ask for a key. Three exceptions hold a key only in the visitor's browser, and the pages say so: Pocket Signer (its own site), the picture book's guest wallet (its own site), and a one-time key inside a gift link. Root `SECURITY.md` is the public wording. Do not weaken it.

On 2026-12-14, from `site/tools.json`:

| | Count |
|---|---|
| Roadmap rows | 160 |
| Live rows | 125 |
| Of those, upgrades to a tool we already have | 31 |
| Live tools (the "94 tools" line) | 94 |
| Hub cards after families fold together | 85 |
| Removed (numbers kept, pages gone) | 34 |
| Building | 1 (Pocket Signer) |
| `buildOrder` | empty |

The 94 versus 85 gap is real in `site/assets/registry.js`. `toolTotals` counts every live tool that is not an upgrade. The hub cards use `oneEntryPerFamily` in `site/assets/families.js`, which shows one card for each family:

- Check a token (report card, verified list, every token graded)
- Contract finder (finder plus known contracts)
- Polls and votes (free polls plus DAO)
- Pay and get paid (pay, gift, tip, split)
- Portfolio (holdings, pool shares, KoinCity)

That drops 9 cards. Group chips add up to 26 + 6 + 21 + 15 + 8 + 9 = 85. The headline still says 94. The 13 Dec 2026 UX note saw the same split.

Play on the hub is 9 games, listed in `site/assets/topics.js` under `play`: weekly challenge, spot the fake, trivia daily, Koin clicker, streak garden, egg hunt, boss raid, word of the block, scavenger hunt. Game night and the scam-text quiz are upgrades on other pages.

## How to run and test (Windows, PowerShell)

Need Node.js 22 or newer. Docker Desktop only for the local chain.

~~~powershell
npm ci
npm test
npm run serve
~~~

`npm run serve` prints a local address. Open http://localhost:8080. Ctrl+C stops it.

`npm test` runs every `*.test.js` file, including the secret scan (`scripts/check-secrets.js`). It does not run `*.e2e.js`.

Before a pull request that changes a page or a contract, also run the matching script in `package.json` (`npm run test:escrow`, `npm run test:layout`, and so on) or `npm run full-check`. Full-check needs Docker and about 1 to 2 hours. There is no GitHub Actions run to hide behind. `CLAUDE.md` lists every `npm run` script, and `tests/commands.test.js` fails if one is missing.

Publish path (Carl's PC, not an AI): `npm run build:pages` refuses to build unless the folder is a clean copy of `main` and every test passes. The usual path is the jobs runner on Carl's PC. Root `SECURITY.md` and `docs/ops/data-refresh.md` describe it. Do not publish from an agent.

## Where things are

| Path | What |
|---|---|
| `site/` | The website. `site/index.html` is the home page. `site/<id>/` is a tool. |
| `site/tools.json` | The tool list: id, number, status, group, page. The README table must match it (`tests/roadmap.test.js`). |
| `site/assets/registry.js` | Hub counts and cards |
| `site/assets/families.js` | Tools that share one card |
| `site/assets/topics.js` | Menu sections |
| `site/assets/shell.js` | Top bar, search, wallet button |
| `site/assets/wallet.js` | Connect Kondor or Pocket Signer. Pages must not call Kondor themselves. |
| `site/book/` | Picture book. Carl's. Do not edit. |
| `tools/<id>/` | Code, unit tests, and `e2e/` for the local chain |
| `standards/` | Written standards |
| `docs/mainnet-readiness.md` | Which contracts passed review, and which are on mainnet |
| `docs/ops/data-refresh.md` | Chain data jobs, now on Carl's PC |
| `tools/local-chain/` | One-command private chain (Docker) |
| `tests/` | Repo tests: roadmap, secrets, no CI, pages, wallet bar |
| `.github/ISSUE_TEMPLATE/` | Bug bounty, sponsor spot, token profile, scam report. No workflows folder. |

A backup copy of the git repo is GitLab `bawcejawn-group/koinos-tools`. The sites are Cloudflare Pages, not GitHub Pages. `README.md` still says "five groups" and "GitHub Pages" in the folder table. That wording is task T4. Do not "fix" it by adding Actions.

## What works

The tools through wallet profile (roadmap number 169) are marked live, except items Carl removed and Pocket Signer (building). Recent `main` work (pull requests 266 to 270, 12–13 Dec 2026) moved publishing back to GitHub with no Actions, pointed links at GitHub, and landed escrow and cross-chain audit follow-ups (AB-154 and the step 3 review). Those follow-ups are in the code. They are not a mainnet deploy.

Sponsor spots (`site/sponsor-spots/`), partner links (`site/partner-links/`) and the classroom pack (`site/classroom-pack/`) are live pages. The home Support box is filled from `donate.koinos` in `site/tools.json` by `site/assets/hub.js`. The raw HTML still has the old "will be listed here soon" sentence for when JavaScript is off. Do not paste the tip address into a new file.

Home "What do you want to do?" has 11 task links in `site/index.html`. None of them is Play.

## Known issues

1. **94 vs 85.** Headline and "Showing all" disagree. Task T1.
2. **No Play button** on the home task row. Task T2.
3. **Phone home is tall.** Book banner, tour banner, share line and Pocket Signer line sit above the task buttons (`site/index.html`). Task T3.
4. **README wording** still says five groups. There are six, including Play. Task T4.
5. **Contracts not uploaded by Carl yet** (source of truth: `docs/mainnet-readiness.md`, do not copy addresses into new docs): gift links, airdrop claims, DAO voting, token lock. Multisig must not be uploaded until approve binds the exact calls. Escrow version 1 is live; version 2 is a newer build and A Few Pools owns escrow, so this repo does not upload it. Cross-chain mainnet switch stays off. The home page already points person-to-person escrow at A Few Pools. The airdrop page says sending works and "let people claim" is not live yet.
6. **Picture book.** BUN, FLOUR and the Mana sponsor are on mainnet. `site/book/real.js` turns real claims on (a sponsor address is set, so the real-claim button exists). Practice mode still runs first, inside the browser. Carl is handling the book. Do not change `site/book/` or the book contracts. Older notes that said the book does not use the tokens are behind this code. Leave the switch as Carl left it.
7. **Pocket Signer** is status `building` with `site` set and `page` null. The hub hides it from Coming soon (`ownSite` in `registry.js`). Marking it `live` would fail the test that a live item needs a page on this site. Task T7 is Carl's call.
8. **No CI by design.** A green check on GitHub will not appear. The pull request text must say which tests ran.
9. **Two open GitHub issues**, both governance proposals filed by the governance tool, not bug reports: issues 67 and 68 (updated 2026-12-09). No other open issues showed up on 2026-12-14.

## Open pull requests

None on 2026-12-14. `gh pr list --state open` returned an empty list.

## Branches and the closed cursor pull requests

33 remote branches are not contained in `main`. Their pull requests are closed, not merged. Do not merge them. Main has moved, and merging an old branch would drag dead history. A later pull request rebuilt most of the same features.

Cursor branches, all closed without merge on 8–9 Dec 2026. The non-book behaviour was found again on `main` on 2026-12-14:

| PR | Branch | What it was | On main now? |
|---|---|---|---|
| 139 | `cursor/chain-memory-blank-fingerprint-ade6` | Blank code fingerprint crashed chain memory | Yes. Test in `tools/chain-memory/test/summary.test.js` |
| 140 | `cursor/hide-stray-null-text-ade6` | Stray word "null" on history, split bill, tip jar | Yes. `site/assets/viewer.js` |
| 141 | `cursor/kondor-connect-timeout-ade6` | Kondor connect waits forever | Yes. `site/assets/wallet.js`, `tests/e2e/kondor-miss.e2e.js` |
| 142 | `cursor/not-live-banners-ade6` | Say what is not on mainnet | Partly. Home escrow hint and airdrop page say so. Task T5 checks the rest |
| 143 | `cursor/wallet-health-score-3946` | Wallet health score | Yes. `tools/wallet-scanner/src/scanner.js` |
| 144 | `cursor/split-bill-bad-amount-ade6` | Reject a bad amount | Yes. `tools/split-bill/src/split.js` refuses words and minus amounts |
| 145 | `cursor/raffle-free-entry-3946` | Free-entry raffle rules | Yes. `site/raffle/` |
| 146 | `cursor/book-one-wallet-bar-ade6` | Book wallet bar | Book. Closed. Do not re-apply |
| 147 | `cursor/portfolio-savings-goal-3946` | Portfolio savings goal | Yes. `site/portfolio/index.html` |
| 148 | `cursor/book-quiz-shuffle-ade6` | Book quiz shuffle | Book. Closed. Do not re-apply |
| 149 | `cursor/book-swap-link-ade6` | Book swap link | Book. Closed. Do not re-apply |
| 150 | `cursor/book-readiness-doc-ade6` | Book readiness doc | Book. Closed. Do not re-apply |
| 160 | `cursor/book-practice-coin-names-ade6` | Practice coin names | Book. Closed. Do not re-apply |

Other unmerged `claude/*` branches (audit2-bugs, book-setup-payer, boss-raid, bun-dao-local-test, claims-hardening, donate-address, evm-offer-board, installable-app, kondor-sites, partner-links, pocket-fingerprint-visible, three project-thread branches, qr-maker, ref-links, search-previews, setup-repo, swap-fee, upgrade-page-layout) look like work that later landed from other branches, plus two experiments that never merged: the book set-up payer WIP, and a local-chain BUN DAO proof. Leave them. Carl can delete a branch after he is sure. An agent must not delete or merge them.

## The 7 Dec 2026 roadmap

`ai-engine/ROADMAP.md` says what from that 77-item, 8-phase plan is already live, and what is still the finish list. Do not paste that plan in again as new tasks.

## Risks

- A helper that "helps" by deploying, turning on Actions, or editing the book can spend Carl's Mana, get the GitHub account restricted again, or publish the guest-wallet site by mistake.
- Public nodes rate-limit. A failed browser read must say "did not load, scan again", never a finding (`CLAUDE.md`).
- koilib in the browser must not decode an ABI that came from the chain or from a person (`tests/browser-abi-safety.test.js`).
- Same-origin Pages sites can script each other. Pocket Signer has its own site for that reason. Do not move it onto bawcejawn.github.io.
