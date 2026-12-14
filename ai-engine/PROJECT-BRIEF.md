# Project brief — Koinos Tools

## One-line goal

Keep https://koinos-tools.pages.dev/ as a free, open set of browser tools for the Koinos blockchain that never ask for a private key, and finish the tools that are already built.

## Who it is for

Anyone on Koinos: beginners (picture book, tour, glossary, games), everyday wallet users, and developers. The first community users are A Few Pools (https://afewpools.com) and Knode Games (https://knodegames.com). The owner is Carl Padavano (`bawcejawn` on GitHub). He uses Windows, PowerShell, Cursor Pro with Grok Bot, and Claude Code.

## What the repo is

Public MIT code for three Cloudflare Pages sites:

- Koinos Tools hub: https://koinos-tools.pages.dev/
- Picture book, its own site: https://sams-koinos-book.pages.dev/ (source in `site/book/`)
- Pocket Signer, its own site: https://pocket-signer.pages.dev/ (source in `tools/pocket-signer/`)

On 2026-12-14, `site/tools.json` has 160 roadmap rows: 125 live, 34 removed, 1 building (Pocket Signer, which already has its own site). Of the live rows, 31 are upgrades to a tool that already exists. That leaves **94 live tools**. The hub folds overlapping tools into one card, so the search line says **85**. That mismatch is the first code task.

The Play group on the hub is 9 games. Two more play ideas are upgrades on pages that already exist (game night on Fair game helpers, scam-text quiz on Spot the fake).

`buildOrder` in `site/tools.json` is empty. Carl scrapped every unbuilt roadmap item on 2026-12-12. The work now is making the live tools fully work, including the contracts that still need his upload, plus the small front-door fixes in `ai-engine/TASKS.md`.

## What "done" looks like

- The hub count and the "Showing all" line describe the same set of tools, and the home page has a clear way into Play.
- A newcomer can run `npm ci`, `npm test` and `npm run serve` from the README on Windows.
- Every live tool either works on mainnet for what its page promises, or the page says, in plain words, that it is practice-only until Carl uploads the contract.
- `npm test` passes. Chain and page changes also pass `npm run full-check` (or the `npm run test:*` scripts they touch) before merge.
- No secrets in git. No GitHub Actions. No AI deploy to mainnet.
- The picture book is unchanged by AI unless Carl asks.

## In scope

- Front-door fixes (count, Play button, phone home).
- Leftover bugs from the December 2026 UX review, one small pull request each.
- Click-by-click mainnet steps for Carl, written only. He signs and uploads.
- Keeping this kit current (`ai-engine/HANDOFF.md`, `ai-engine/TASKS.md`).

## Out of scope until Carl says otherwise

- Editing the picture book or its contracts.
- New roadmap items, the old list of 100 ideas, or turning removed items back on.
- GitHub Actions or any paid service.
- Selling, emailing sponsors, or posting to Telegram, Discord or X (the pages exist; Carl does the outreach).
- White-label copies, courses, merch, or paid APIs from the 13 Dec 2026 money notes. Those are business ideas, not the next code.

## Constraints

- Stack: static HTML, CSS and JavaScript in `site/`, tool code in `tools/`, standards in `standards/`. Node 22. No app server.
- Visitors read public Koinos nodes from their own browser. They sign in Kondor or Pocket Signer.
- Budget: free GitHub, free Cloudflare Pages, Carl's own PC. Ask before anything that costs money.
- Tests: Node's built-in test runner. `npm test` skips `*.e2e.js`. Those need Docker or Playwright and a `npm run test:*` script.
- There is no CI. `tests/no-ci.test.js` fails if a workflow file comes back.

## Decisions already made

See `ai-engine/DECISIONS.md`. The short list: Carl merges, Carl deploys, the book is his, no Actions, labelled sponsor spots instead of ads, A Few Pools owns escrow and the cross-chain switch.

## Open questions only Carl can close

1. Upload the contracts that are still off mainnet (gift links, airdrop claims, DAO voting, token lock), or leave those pages marked practice-only? Multisig stays off until its next audit. Escrow version 2 and cross-chain stay with A Few Pools.
2. Is Pocket Signer's roadmap status staying "building" (it has no page on this site, so the tests will not let it be "live" here)?
3. When should the old remote branches be deleted? None of them are open pull requests. See `ai-engine/HANDOFF.md`.
