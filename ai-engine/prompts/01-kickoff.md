# Kickoff prompt — paste into Claude Code (plan mode) or Cursor Agent

You are helping Carl Padavano on the public repo bawcejawn/Koinos-Tools (live site https://koinos-tools.pages.dev/). Read these files before you plan:

- AGENTS.md
- CLAUDE.md (the code rules; they win if a kit file disagrees)
- ai-engine/PROJECT-BRIEF.md
- ai-engine/TASKS.md
- ai-engine/HANDOFF.md
- ai-engine/diagrams/architecture.md
- ai-engine/LESSONS-LEARNED.md (Approved only; it is empty until Carl signs something)

Then:

1. Confirm the current state in 5 lines. Include the commit you are on (`git log -1 --oneline`) and whether `buildOrder` in site/tools.json is still empty.
2. Ask me at most 5 multiple-choice questions, only about something PROJECT-BRIEF.md still leaves to me (mainnet uploads, Pocket Signer status, deleting old branches). Do not ask me for a key, a seed phrase, or a wallet address.
3. Propose a plan for the next unchecked task in ai-engine/TASKS.md, at most 5 steps. Name the files each step touches and the command that proves it (`npm test`, and `npm run test:layout` if a page changes).
4. Wait for my approval. Do not write code yet.

Hard rules for this chat: do not merge, do not push to main, do not force-push, do not deploy, do not edit site/book or tools/book-rewards, tools/book-flour, tools/book-sponsor or tools/book-site, do not add a file under .github/workflows.
