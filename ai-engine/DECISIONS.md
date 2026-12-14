# Decisions — Koinos Tools

Why the project is shaped this way. Future sessions should follow these unless Carl writes a new decision here.

## D1 — 2026-12-14 — The finish line is the live tools, not a new build queue

- **Why:** On 2026-12-12 Carl removed every roadmap item that was not built and emptied `buildOrder`. The README says the work is making the 94 tools work fully, including mainnet contracts he still has to upload.
- **Alternatives considered:** Keep building the 7 Dec 2026 list of 77 items and the 100-idea appendix.
- **Revisit when:** Carl names one new idea. Add it at the end with `npm run new-tool -- plan`, as `planned`. Do not reuse a removed number.

## D2 — 2026-12-12 — No GitHub Actions and no other CI

- **Why:** GitHub suspended the account on 2026-12-10 over Actions use. Carl's words: all testing happens before anything is pushed into a system that can suspend him. `tests/no-ci.test.js` fails if a workflow returns.
- **Alternatives considered:** A tiny test workflow that only runs `npm test`.
- **Revisit when:** Carl says so in writing. Do not propose it as a lesson.

## D3 — 2026-12-12 — Cloudflare Pages, three sites

- **Why:** The hub is https://koinos-tools.pages.dev/. The book and Pocket Signer each have their own site so a page on the hub cannot read their keys. GitHub holds the code. A GitLab repo is a backup copy.
- **Alternatives considered:** GitHub Pages on bawcejawn.github.io for everything.
- **Revisit when:** Carl moves the hub to a domain he owns. Item 150 (our own web address) was removed, so do not start that move unless he asks.

## D4 — Ongoing — Carl merges, Carl deploys, agents do not

- **Why:** He is the owner. Uploads spend his Mana. `CLAUDE.md` forbids mainnet writes from an agent.
- **Alternatives considered:** Let a coding agent merge after tests pass. He has allowed that only for Claude, and only after the gates in `CLAUDE.md`. This takeover does not use that permission. This kit's pull requests wait for him.
- **Revisit when:** He says a specific agent may merge a specific pull request.

## D5 — 2026-12-14 — The picture book stays Carl's

- **Why:** His takeover note: he is handling the book. BUN, FLOUR and the sponsor are on mainnet. `site/book/real.js` already points real claims at the second sponsor. Practice mode still comes first.
- **Alternatives considered:** An agent "finishes" the book so it uses the tokens. The code already offers the real claim. Changing it without him is the wrong move.
- **Revisit when:** He asks, in that chat, for a book change.

## D6 — 2026-12-08 — One card per family of tools

- **Why:** Overlapping tools should share a page of tabs (`site/assets/families.js`). The hub, menus and footer show one entry per family. Each tab keeps its own address.
- **Alternatives considered:** One home card per roadmap row (that is the 94). The cards are the 85.
- **Revisit when:** Task T1 makes the two numbers explain each other. Do not delete families to make the numbers match.

## D7 — 2026-12-06 onward — No ad networks. Labelled sponsor spots.

- **Why:** The site promises no ads. Sponsor spots and partner links are live and labelled. Paying must not change a grade, a warning or a verified mark.
- **Alternatives considered:** Banner ads.
- **Revisit when:** Carl wants a new kind of paid placement. It stays labelled, and it stays out of the safety grades.

## D8 — 2026-12-08 onward — A Few Pools owns escrow and the cross-chain contracts

- **Why:** `docs/mainnet-readiness.md` says no new escrow upload from this repo, and the cross-chain mainnet switch stays off until A Few Pools is in sync. The home page points a real person-to-person deal at A Few Pools.
- **Alternatives considered:** Upload escrow version 2 from Koinos Tools.
- **Revisit when:** A Few Pools asks for a sync, and Carl agrees. Still no agent deploy.

## D9 — 2026-12-09 — Games stay free

- **Why:** Play is free in the browser. No paid entry, no gambling words. Optional chain saves, when a game has them, show who pays the Mana before anyone signs.
- **Alternatives considered:** Prize pools people pay to enter.
- **Revisit when:** Never for a paid entry. A sponsor may pay for a labelled week. Players still pay nothing.

## D10 — 2026-12-14 — AI engine files sit beside the code, not inside it

- **Why:** Carl asked for a takeover kit in the shape of his course template, tailored to this repo, without changing tools or contracts.
- **Alternatives considered:** Rewrite root `CLAUDE.md` into the short course file. That would delete the real rules and break `tests/commands.test.js` and `tests/docs-match-code.test.js`. The course pointer was added at the top instead.
- **Revisit when:** A rule in `CLAUDE.md` and a rule in `AGENTS.md` conflict. `CLAUDE.md` wins for code. `AGENTS.md` wins for session habits that `CLAUDE.md` does not mention.
