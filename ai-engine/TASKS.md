# Tasks — Koinos Tools

Status: `[ ]` todo, `[~]` doing, `[x]` done. `needs:` is what must be finished first. Tasks with no shared files can run in parallel (`ai-engine/docs/WORKTREES.md`). Effort is S (one sitting, one file or two), M (a few files, a browser check), L (many pages, or Carl has to sign on mainnet).

Carl merges every pull request. No task below is a license to deploy, to edit the book, or to add GitHub Actions.

- [x] T0: Add the AI engine kit (this pull request). (needs: —) Effort S.
  - **Done when:** `ai-engine/` and the root agent files exist, app and contract code are unchanged, and the pull request is open from `ai-engine-setup`.

- [ ] T1: Make the hub counts agree. (needs: —) Effort S.
  - **Why:** `toolTotals` in `site/assets/registry.js` says 94 live tools. The cards and "Showing all" use one card per family and say 85. Visitors see both.
  - **Files:** `site/assets/registry.js`, `tests/registry.test.js`. Do not change statuses in `site/tools.json` to fake the number.
  - **Done when:** The headline and "Showing all" describe the same set, the sentence says whether a family counts as one, and a test fails if the two numbers drift apart. `npm test` passes.

- [ ] T2: Add a "Play a game" starting button. (needs: —) Effort S. Can run beside T1 (different files). Do this before T3.
  - **Why:** `site/index.html` has 11 "What do you want to do?" links and none for Play. The 13 Dec 2026 note asked for this.
  - **Files:** `site/index.html`. Point at the Play group (`contents/?group=play`) or the first game, in the same style as the other task links.
  - **Done when:** The button is visible on the home page, it opens Play, and `npm run test:layout` still passes (Playwright). `npm test` passes.

- [ ] T3: Shorten the phone home page. (needs: T2) Effort M.
  - **Why:** The book banner, tour banner, "Share the book" line and Pocket Signer line fill a 390px screen before any task button.
  - **Files:** `site/index.html`, `site/assets/style.css`. Keep the book and the tour reachable. Fold or shrink them on a narrow screen.
  - **Done when:** At 390px width the first task button is on screen without scrolling past those four blocks. Checked in a browser, desktop and phone width. `npm run test:layout` passes.

- [ ] T4: Fix the stale group sentence in the README. (needs: —) Effort S.
  - **Why:** `README.md` says the site has five groups (Wallet, Make your own, Developer, Network, Trading). Play is a sixth group. The folder table still says "GitHub Pages". The site is Cloudflare Pages.
  - **Files:** `README.md` only. Do not change the roadmap table (a test matches it to `site/tools.json`).
  - **Done when:** The sentence names all six groups, the folder line says Cloudflare Pages, and `npm test` passes.

- [ ] T5: Close the December UX leftovers that are already fixed, and list what is still open. (needs: —) Effort M.
  - **Why:** Pull requests 139–150 and 160 were closed without merge. The non-book fixes were rebuilt on `main` (see `ai-engine/HANDOFF.md`). Item 142 (not-live banners) is only confirmed on the home page and the airdrop page.
  - **Files:** read first, then one small pull request per real bug. Do not reopen the old cursor branches.
  - **Done when:** Each of old roadmap items 1–12 (the "broken or not live" list in the 7 Dec plan) is marked "already on main" with a file path, or has its own open task. Book items stay "Carl's, not touched".

- [ ] T6: Phone pass on tabs, wide tables and copy buttons. (needs: —) Effort M. Can follow T3 so the home page is not in two chats at once.
  - **Why:** The 7 Dec review said the wallet tab strip clips, some tables slide sideways, and copy buttons are about 24px tall. The 13 Dec note said this was not re-checked.
  - **Files:** wherever `npm run test:layout` fails at 390px, plus `site/assets/style.css`.
  - **Done when:** Layout test passes at phone width, wide tables wrap or show a swipe cue, and copy buttons are easier to tap. Checked in a browser.

- [ ] T7: Confirm Pocket Signer's roadmap status with Carl. (needs: Carl) Effort S.
  - **Why:** It is `building` in `site/tools.json` because a `live` item must have a page on this site. The product already runs at its own site, and the hub hides it from Coming soon.
  - **Done when:** Carl says "leave it building", or a pull request explains the status in the README without marking it live and without failing `tests/roadmap.test.js`.

- [ ] T8: Leave the picture book alone. (needs: —) Effort S. Standing rule, not a code task.
  - **Why:** BUN, FLOUR and the sponsor are on mainnet. `site/book/real.js` already offers a real claim after practice. Carl is handling the book.
  - **Done when:** No pull request in this finish plan edits `site/book/`, `tools/book-rewards/`, `tools/book-flour/`, `tools/book-sponsor/` or `tools/book-site/`.

- [ ] T9: Mainnet checklist for Carl only. (needs: Carl, and a fresh read of `docs/mainnet-readiness.md`) Effort L.
  - **Why:** Gift links, airdrop claims, DAO voting and token lock passed review and are not uploaded. Multisig must wait for the exact-calls audit. Escrow version 2 and cross-chain are A Few Pools' to ship. An upload is on the order of tens of KOIN of Mana. Carl signs it himself.
  - **Done when:** A short click-by-click note exists for each contract he still wants, he has uploaded it himself or he has said "leave it off", and the page text matches that choice. No agent uploads anything.

- [ ] T10: Sponsor spots and partner links, Carl's side. (needs: —) Effort S for Carl. No code unless a page is wrong.
  - **Why:** Both pages are live (roadmap 151 and 154). The 13 Dec note said selling them is the first money step, with no ad network. Empty sponsor weeks already show A Few Pools and Knode Games.
  - **Done when:** Carl has decided to promote `site/sponsor-spots/` or to wait. An agent does not email anyone or post for him.

- [ ] T11: Confirm chain data is refreshing on Carl's PC. (needs: Carl) Effort S.
  - **Why:** GitHub Actions are off. `docs/ops/data-refresh.md` says the PC runner refreshes health, mana costs, pool depth, chain memory, grades, eggs and "this week". Some pages show a dated file or "no data yet" until that runner publishes.
  - **Done when:** Carl says the runner is publishing, or he names the pages that are stale. Nobody adds a workflow file to "fix" it.

- [ ] T12: Final polish walk. (needs: T1, T2, T3) Effort L.
  - **Why:** This is phase 7 of the 7 Dec plan, still open. Every page, desktop and 390px, wording and the "never asks for a key" line.
  - **Done when:** A written leftover list is empty, or each leftover is a new task with a size. `npm run test:layout` passes.

## Not tasks unless Carl asks

The 100-idea appendix, paid courses, merch, a tools hub for other chains, turning on GitHub Actions, and any edit to the book.
