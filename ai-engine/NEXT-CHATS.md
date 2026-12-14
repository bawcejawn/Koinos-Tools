# Next chats — start these in order

Each block is the whole first message. Paste it into a new chat. Wait until that pull request is merged, or until you have told that chat to stop, before you start the next one that touches the same files. Chat 1 and chat 2 touch different files, so you can run them together if you want. Chat 3 must wait for chat 2 (both edit `site/index.html`).

Do not start a chat that deploys, merges, or edits the picture book.

## 1. Cursor Agent — Fix the 94 and 85 tool counts

Tool: Cursor Pro, Agent, in this repo folder.

~~~
You are in bawcejawn/Koinos-Tools. Read AGENTS.md, CLAUDE.md, ai-engine/PROJECT-BRIEF.md, ai-engine/HANDOFF.md and task T1 in ai-engine/TASKS.md.

The hub headline counts 94 live tools (toolTotals in site/assets/registry.js). "Showing all" counts 85 cards because site/assets/families.js folds tabs into one card per family. Make those two lines agree in plain words. Add a regression test in tests/registry.test.js. Do not change statuses in site/tools.json. Do not edit site/book or any tools/book-* folder. Do not merge, push to main, force-push, or deploy.

Plan in at most 5 steps, then do the work. Run npm test. Update the session note in ai-engine/HANDOFF.md and mark T1 done only if the test passes. Open one pull request. I merge.
~~~

## 2. Cursor Agent — Add a Play a game button

Tool: Cursor Pro, Agent. Start after chat 1 has its plan, or in a worktree if both will edit at once (they should not share files). This chat edits `site/index.html` only.

~~~
You are in bawcejawn/Koinos-Tools. Read AGENTS.md, CLAUDE.md and task T2 in ai-engine/TASKS.md.

site/index.html has a "What do you want to do?" row of 11 links. None opens Play. Add one link, same style as the others, to the Play group (contents/?group=play). The Play games are listed in site/assets/topics.js under play.

Do not edit site/assets/registry.js (that is T1). Do not edit the book. Do not merge, push to main, or deploy.

Run npm test. If you can, run npm run test:layout. Check the home page in a browser at desktop width and at 390px. Open one pull request. I merge.
~~~

## 3. Cursor Agent — Shorten the phone home page

Tool: Cursor Pro, Agent. Start only after chat 2 is merged, because both edit `site/index.html`.

~~~
You are in bawcejawn/Koinos-Tools. Read AGENTS.md, CLAUDE.md and task T3 in ai-engine/TASKS.md.

On a 390px screen, site/index.html shows the book banner, the tour banner, the "Share the book" line and the Pocket Signer line before any "What do you want to do?" button. Shorten that top on a narrow screen so the first task button is visible without scrolling past those four blocks. Keep the book, the tour and Pocket Signer reachable. The Play button from T2 must still be there.

Files: site/index.html and site/assets/style.css. Do not edit the book. Do not merge or deploy.

Run npm test and npm run test:layout. Check desktop and 390px in a browser. Open one pull request. I merge.
~~~

## 4. Claude Code tomorrow — Leftover bugs from the closed December pull requests

Tool: Claude Code, plan mode (type `claude`, then Shift+Tab until you see plan mode). Do this after chats 1 to 3, or tomorrow morning if those are still running. This chat plans first and does not code until you approve.

~~~
You are in bawcejawn/Koinos-Tools. Plan mode. Read AGENTS.md, CLAUDE.md, ai-engine/HANDOFF.md (the table of closed cursor pull requests) and task T5 in ai-engine/TASKS.md.

Pull requests 139, 140, 141, 143, 144, 145 and 147 were closed without merge, and the behaviour was later found on main. Confirm each one still holds by reading the file named in that table. Then check pull request 142 (not-live banners): the home page and site/airdrop/index.html say so; find any signing tool that still looks live on mainnet when docs/mainnet-readiness.md says the contract is not uploaded.

Do not reopen the old cursor branches. Do not edit site/book or tools/book-*. Do not merge or deploy.

Give me a list: already on main (file path), or still open (one proposed pull request, files, and the test command). Wait for me to pick one item before you write code.
~~~

## 5. Grok Bot — Monday watch, no code

Tool: Grok Bot in Cursor. Paste this once. It is a standing check, not a coding chat.

~~~
You are Grok Bot for Carl. Read ai-engine/prompts/11-grok-bot-routines.md in bawcejawn/Koinos-Tools and follow the Monday check. The live site is https://koinos-tools.pages.dev/. Summarize in 5 lines with links.

Do not edit the repo, open a pull request, post, email, deploy, or ask me for a key. If a page does not load, say "did not load" and stop. Remind me that mainnet uploads and the picture book are mine, not yours.
~~~
