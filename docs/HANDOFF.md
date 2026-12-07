# Handoff for the next coding session

Written 2026-12-07, in plain words, so another coding agent can pick this up without asking Carl.
Carl is not technical. He merges pull requests himself. Do not merge. Do not push to `main`. Do not force-push.
Do not deploy any contract to mainnet. Do not ask for or store a private key, seed phrase, or password.

This file lives on each working branch and should be updated in the same commit as the work, not only at the end.

## What this job is

Build the UX review fixes first, then the new ideas, as separate small pull requests.

Sources (uploaded with the task, not in the repo):

- UX review: "Koinos Tools: Full UX Review (Dec 7, 2026)". 30 numbered fixes. Do them in that order.
- Ideas page: "Koinos Tools: 100 New Ideas, 25 Upgrades and a 30-Day Plan".
  - Part B: all 25 upgrades.
  - Part C: onboarding, journeys, points and badges, growth.
  - Part D: Top 15, Top 5 click games, and the 30-day plan.
  - Skip idea 2, The Wall, everywhere. Replace it with idea 6, Word of the Block.
- Do not change the picture book (`site/book/` or the book site). A separate review is looking at it. Carl says BUN and FLOUR are live on mainnet. Leave them alone.
- Where a review fix and an idea are the same thing, do them once.
- If something cannot be a static page plus an optional contract tested on the local chain, do not fake it. Add it to "Couldn't build" below.
- Hold every page to this bar: same look and wording, a first screen that says what it is and what to do first, a sample or try-it button when an address is needed, helpful empty / loading / error states with a next step, clear success, links to the next tool, keyboard and labels, and it must work at 390px wide.
- After the features, do a polish pass over every page.
- Never wait on Carl. Pick a reversible default, write the question in the pull request and in this file, and keep going.
- One feature per branch. Open one pull request at a time. Branch names for this agent must be `cursor/<short-name>-ade6`.

## Repo rules (short)

Full rules are in `CLAUDE.md`. The ones that matter here:

- `npm test` must pass before each pull request. It includes the secret scan. Chain tests (`*.e2e.js`) are not part of `npm test`. Run the matching `npm run test:<id>` when you change that tool and Playwright or Docker is available.
- New tools start with `npm run new-tool`. Upgrades are built inside the tool they upgrade. The kit refuses upgrade items.
- Keep `README.md` and `site/tools.json` in sync. Run `node scripts/site-map.js` after `site/tools.json` changes.
- Tool pages: What it is, Why it matters, How to use it, then the tool. Text from the chain goes in through `textContent`, never HTML. No inline scripts. Keep the Content Security Policy. No new third-party scripts.
- Web pages must not give koilib a protobuf ABI that came from the chain or from a person (`tests/browser-abi-safety.test.js`).
- Signing happens in the person's own wallet. Show who pays and the Mana before any signature. Games are free, badges only, and must not use the words bet, wager, odds, jackpot, or gamble.
- Test contracts only on `tools/local-chain`. Reading public mainnet data is fine.

## How to run the tests

```sh
npm ci          # only if node_modules is missing. .npmrc disables install scripts.
npm test        # every fast test, including the secret scan. Do this before each PR.
node --test tools/<id>/test/*.test.js
npm run test:chain-memory    # browser test. Needs Playwright's Chromium. Not part of npm test.
npm run serve                 # preview at http://127.0.0.1:8080
```

Node 22 or newer. A page test that needs a browser is `tools/<id>/e2e/*.e2e.js` and is skipped by `npm test`.

## Pull requests opened

1. https://github.com/bawcejawn/Koinos-Tools/pull/139 on `cursor/chain-memory-blank-fingerprint-ade6`. Chain memory crash (UX review fix 3).
   - Ready to merge after CI is green. `npm test` passed here (2319 pass, 0 fail) and `npm run test:chain-memory` passed.
   - The page no longer crashes when a contract has no code fingerprint. A `?address=` link fills the box even if the overview fails. Try KOIN and Try A Few Pools work. An empty look-up says what to type. The real "data last updated" time is shown.
   - It does not upload anything and does not touch a wallet.

## Merge order

Merge in the order the pull requests were opened. Later ones do not stack on earlier ones unless this file says they do. `docs/HANDOFF.md` will conflict if two open pull requests both change it. Keep the copy from the latest branch.

## In progress

This branch, `cursor/hide-stray-null-text-ade6`, is UX review fix 5. The pull request link goes in the list above as soon as it is opened.

Cause: the browser prints the word "null" when a page passes a missing piece to `append` or `replaceChildren`. Wallet history did that under every "Made block" line (a block has no transaction link). Split the bill and Tip jar did it when there was no note and no name warning, and two missing pieces in a row became "nullnull".

Fix: `keepNodes` in `site/assets/viewer.js` drops null and undefined. The three pages use it. Tests: `tests/viewer.test.js`, `tools/wallet-history/e2e/page-text.e2e.js` (added to `npm run test:wallet-history`), and a "no word null" check in the split-bill and tip-jar browser tests.

Next after this pull request: UX review fix 4, the Kondor hang, merged with idea 78. New branch off `main`. Do not stack it on this branch. Details are in item 4 below.

## Remaining work, in order

Do the UX review's 30 fixes first. Numbers below match that list. Then the ideas. Enough detail is here to start without re-reading everything. The review's "best single fix" for each tool is the `y` field in the review source. Do that too when you touch the tool, if it is not already in the numbered fix.

### Broken or not live

1. Escrow. Do not deploy. The page already has an amber "not live" box. Make path 7 ("Trade with someone, no middleman") open a tool that works today. Sensible default: path 7 goes to Pay me links, with a second tile for Swap links. On the escrow page, put the A Few Pools escrow link as the big button at the top. Remove the sentence "On mainnet, Carl does it once and its address is filled in above." Put the deploy steps in the pull request for Carl (the repo already has `npm run build:escrow-contract` and `npm run test:escrow`). Home paths live in `site/assets/hub.js` and `site/index.html`.
2. Airdrop claims and the "let people claim" option. Do not deploy. Banner at the top of `site/airdrop-claims/`, on the claim option in `site/airdrop/`, and on gift links, saying not live on mainnet yet, before anyone presses a button. Take claims out of path 6's "more like this" until it works. Deploy steps for Carl go in the pull request (`npm run build:claims-contract`, `npm run test:airdrop-claims`). Gift links: the contract is not on mainnet; say so at the top of the link section, and do not tick "Free to claim, add 0.2 KOIN" by default.
3. Chain memory. IN THIS BRANCH. See pull request 1.
4. Connect Kondor hang, merged with idea 78 (Connect Button Kit). `site/assets/wallet.js` already times out the header button (`withTimeout`), but each tool's own Connect button calls Kondor and disables other buttons with no cancel. Find every `connect-kondor` / "Waiting for Kondor" handler (allowances, wallet-proof, token-launch, airdrop-claims, community-polls, and the review's "8 tools"). After about 5 to 10 seconds say "Kondor not found" with the official install link, add Cancel, and do not leave other buttons grey. Build it once in `wallet.js` (or a small `site/assets/connect.js` loaded by `wallet.js`) and use it everywhere. Idea 78 also wants Koin Vault and WalletConnect. Default: Kondor timeout and install link now; Koin Vault only if the repo already has a safe pattern; WalletConnect only if it can be vendored and pinned with no new account. If WalletConnect needs a paid project id, skip it and say so. Tests: `tests/wallet-bar.test.js` and `npm run test:wallet-connect`.
5. Stray "null" and "nullnull" text. Wallet history under every "Made block" line (`site/wallet-history/`). Split the bill page (`site/split-bill/`). Tip jar visitor page (`site/tip-jar/`). Hide empty fields. Add a test that a missing memo or name renders as nothing, not the word null.
6. Split the bill: a line like "Bad: abc" or "Neg: -5" is accepted as a name. Reject a bad amount after the colon and say so next to the button. `tools/split-bill/`.
7. Token launch: steps 1 to 4 accept supply -5, 99 decimals, and a 50% tax, and only Review complains. Check each field as it is typed, in red, and show "you will need about N KOIN" at the top. `site/token-launch/`. Mana numbers: a contract upload is about 36 Mana, so about 40 KOIN with a little room. Do not invent a tighter number. The page must still refuse a real mainnet send from this agent.
8. Token lock, community polls, DAO voting, and multisig have nothing to open on a first visit. Do not deploy a shared lock to mainnet. Default: a clearly labelled sample that is read-only, plus a one-line reason under every grey Review button ("Open a lock first", "Open a poll first", "Open a multisig first"). If no real mainnet sample address exists in the repo, say "no shared contract on mainnet yet" at the top and pre-fill the practice-chain example only when the network is the local chain. Do not invent a mainnet address.
9. Two traps. Mana calculator: "Measure again from the newest blocks" wipes the cost table down to one row. Keep the old rows, or drop the button. A mistyped address must not say "Type a number". `site/mana-calculator/`. Transaction explainer: clicking an example silently sets the network to "Do not read the chain". Examples must not change the network. If the network is not the default, the Advanced box should show that. `site/tx-explainer/`.
10. Token holders: KOIN percentages from a tiny slice of history look like facts. Show "not enough read yet" until the read covers most of the supply. `site/token-holders/` and `tools/token-holders/`.
11. Swap and quote: live mode skipped A Few Pools, and a big price loss is not red. List which exchanges were left out and turn a large price impact red. `site/swap-quote/`. There is already a planned upgrade, "Price impact warning" (roadmap 85). Build it here once.
12. Put every error next to the button that was pressed, and a one-line reason under every grey button. Known spots: Airdrop "Check the list" (message lands on step 4), Token lock and Multisig Review, Gift links (asks for Kondor before saying the link contract is not live).

### Trust

13. Cross-chain swaps: "practice only, needs 2 wallets" at the top. Remove "MAINNET, real money" names from the dropdown while mainnet is off. Move the tool under Advanced in the menu (`site/assets/topics.js`). `site/cross-chain-swap/`.
14. Token report card: no green "Swap on A Few Pools" button on D or F; show a plain warning instead. Reword "Who made this token?" so the real KOIN's payer does not read like an accusation. `site/token-report-card/`.
15. Explain Mana in one sentence on every page that can sign, link the Mana calculator, and show "you will need about N KOIN". Replace the airdrop page's practice-chain Mana figure (about 0.013) with the mainnet send figure the Mana calculator already publishes (about 1.05). Read the number from `site/mana-calculator` data, do not hard-code a second copy if a file already exists.
16. Local test chain page: name the exact file (`start-local-chain.cmd`) in the steps and in the Check error. Explain the Windows "More info, then Run anyway" warning instead of only saying to click past it. Fix the dead link `github.com/roaminro/local-koinos` if it still 404s. `site/local-chain/`.
17. Add the "never asks for a key" line on Token list, Fair price, Swap and quote, Upgrade transparency, and ABI registry if the body is still missing it. Portfolio: a non-token row must say "Not a token, ignored", not a raw "?" error.

### Home paths, orphans, phone, polish

18. Home paths. Today 8 paths reach about 18 tools. Add paths for paying and getting paid, prices and swaps, network news, and votes and giveaways. Change "Showing all 92 tools" to a live count such as "50 tools live, 42 coming". Files: `site/index.html`, `site/assets/hub.js`, `site/tools.json`. This overlaps Part B upgrade 1. Do it once.
19. Path 1 must reach Token report card and Every token, graded. "More tools like this" (`site/assets/related.js`) must follow the job, not the first six tools in the group. Part B upgrade 8. One pull request.
20. Do not merge whole tools into one page in this pass. That hides URLs people already use. Default: cross-links and shared tabs only where a tab already exists (wallet bar). Note "full merge not done" in the pull request. A real merge of Pay, Gift, Tip, and Split, or of the three token-check pages, is a later pull request if Carl still wants it.
21. One address query name. Some pages use `?address=`, allowances uses `?owner=`, Mana calculator takes neither. Accept `?address=` everywhere and keep the old name working. `site/assets/wallet.js` fills `[data-wallet-fill="koinos"]`.
22. Phone: wallet tab strip clipped on Portfolio, Wallet history, Wallet scanner, Allowances. Let it wrap or show "swipe for more". `site/assets/style.css` and `site/assets/wallet.js`.
23. Phone: Governance tracker slides sideways once live data loads. Let long addresses wrap. `site/governance/`.
24. Phone: wide tables on Network health, Token list, and ABI registry need a "swipe for more" cue or stacked rows.
25. Phone: taller Copy buttons and tick boxes. Phone menu should list tools, not only six group names. `site/assets/shell.js`, `site/assets/copy.js`, `site/assets/style.css`. Check `npm run test:layout` if Chromium is installed.
26. Favicon so tabs are not blank. One icon under `site/`, linked from the shared shell or every page head. No remote image.
27. Home support block still says the tip address will be listed soon. `donate.koinos` in `site/tools.json` is null. Default: point the block at the Tip jar page and say Carl has not set a tip name yet. Do not invent an address.
28. Escrow internal sentence. Do this with fix 1.
29. Home counter. Do this with fix 18.
30. Dead links: `github.com/roaminro/local-koinos` (do with fix 16) and the block production guide on the burn rewards page. Find the current docs.koinos.io page or remove the link. `site/burn-rewards/`.

### Ideas after the review fixes

Same safety rules. One pull request each, or a small group when they share one file. Suggested order, foundations first:

- Idea 78 is fix 4. Do not build it twice.
- Idea 41, Why won't it send: one page that checks Kondor, network, locked KOIN, and Mana. Read-only. Use `npm run new-tool`.
- Idea 37, Share cards: a picture and a link for a grade or a score, drawn on this site (canvas or SVG we control). No third-party image host.
- Idea 22, Spot the Fake, and idea 10, Trivia: play in the browser with no wallet. Rounds from the token list and look-alikes already on the site. Saving a score on chain waits for the game kit.
- Idea 45, I think I got hacked: a numbered guide linking to allowances and the wallet scanner. No signing inside the guide.
- Idea 76, Game kit, and idea 77, Fair game helpers: contracts tested only on the local chain, with the independent-review note in the pull request. Carl deploys. Pages must work before any contract is on mainnet ("not live yet", play in the browser).
- Idea 1, Koin Clicker, on that kit, with idea 83, Mana budget helper (a plain function: plays left, full again at this time).
- Idea 6, Word of the Block, instead of The Wall. Daily word can be chosen in the browser from a word list in the repo. Do not copy the New York Times word list. Posting a result is optional and not live until the contract is deployed.
- Idea 4, Streak Garden, and idea 11, Boss Raid: same kit. Badges only.
- Idea 36, Koinos Wrapped: read-only card from wallet history and portfolio. December is a fine default year, and the page should say which dates it used.
- Idea 26, Morning page; idea 32, Weekly challenge; idea 40, Group chat bot recipe (a GitHub Action recipe like `tools/event-recipes`, no secret in the repo).
- Idea 86, Sponsored daily game: a one-page offer in the pull request. Do not email anyone. Do not spend money. The sponsor contract is not live.
- Part B upgrades not already covered: sample wallet button on address tools (upgrade 2, can be shared with fix 21), phone layout (fixes 22 to 25), support block (fix 27), Mana line (fix 15), token report share and compare (ideas 37 and 70), wallet scanner score, token grades "most improved", raffle free-entry rules, poll of the day, claim-your-name as a link not a new flow, gift card themes, address-book labels from history, wallet-history weekly story, portfolio goals, health light in the footer, glossary hovers. Planned tools that do not exist yet (shop checkout, official links, price alerts, My Koinos card, glossary, Get KOIN safely): add them with `npm run new-tool` only when their idea is actually built. Do not mark them live if the page is a stub.
- Part C: a "Koinos Passport" page can be a read-only profile that counts what the chain memory and local game records already show. Points are not money and cannot be bought. No tracking script. Journeys are "Step 2 of 5" plus the related-tools change from fix 19. Onboarding step 1 can be a home link to Spot the Fake once that page exists.
- Final polish pass: walk every live tool page at desktop and 390px and fix leftover dead ends. Several small pull requests, not one giant diff.

## Couldn't build

Nothing yet. Expected skips, unless the code proves otherwise:

- The Wall (idea 2). Carl said skip it.
- Mainnet deploys of escrow, airdrop claims, gift links, game contracts, and a shared token lock. Pages may say "not live yet". Carl deploys.
- WalletConnect, if it needs a project id or a remote script.
- Anything that needs a paid host, a Telegram bot token, or a secret.
- Telegram Mini App (idea 97), merch (idea 93), and paid plans (ideas 89 to 92, 95). Describe them as not built. Do not take payment.
- The picture book. Out of scope for this run.

## Questions for Carl

No answer needed before the next pull request. Defaults already chosen are in the items above.

- Tip jar: there is still no `donate.koinos` in `site/tools.json`. The home block will point at the Tip jar page until you set a name.
- Path 7 will point at Pay me links, with Swap links beside it, until you deploy escrow.
- WalletConnect will be left out of the connect kit if it cannot be vendored for free.
- Full "merge these tools into one page" from the review will not be done in the first pass, so old links keep working.

## Final report (fill in as pull requests open)

- Pull requests, what each does, and whether it is ready to merge: see "Pull requests opened".
- Merge order: see above.
- Couldn't build: see above.
- Questions: see above.
