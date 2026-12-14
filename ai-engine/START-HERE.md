# Start here — Koinos Tools

You are Carl. This repo is already a real project. The AI engine kit was added on 2026-12-14 so Cursor, Claude Code and Grok Bot can take over without guessing.

The live site is https://koinos-tools.pages.dev/. The code is https://github.com/bawcejawn/Koinos-Tools.

## First hour (PowerShell)

1. Install Node.js 22 or newer if `node -v` fails: https://nodejs.org, the LTS button, Next until it finishes. Close PowerShell and open it again.
2. Open PowerShell in the repo folder (the one that contains `package.json`).
3. Install the pinned libraries once:

~~~powershell
npm ci
~~~

4. Run the fast tests:

~~~powershell
npm test
~~~

You want `fail 0` at the end. The first full run can take a few minutes.

5. Preview the site:

~~~powershell
npm run serve
~~~

Open http://localhost:8080. Press Ctrl+C to stop.

6. Open that same folder in Cursor (File, Open Folder). Cursor reads `AGENTS.md` and `.cursor/rules/` by itself.

7. Read `ai-engine/PROJECT-BRIEF.md` and `ai-engine/HANDOFF.md`. Then start chat 1 in `ai-engine/NEXT-CHATS.md`.

Docker Desktop is only for the local test chain and `npm run full-check`. You do not need it to preview the site.

## What you open, and when

| Tool | Use it for |
|---|---|
| Cursor Pro (Agent) | Small code fixes. Chats 1 to 3 in `ai-engine/NEXT-CHATS.md`. |
| Claude Code | Tomorrow, for a careful read of old bugs. Plan mode: type `claude`, then Shift+Tab until you see plan mode, then paste `ai-engine/prompts/01-kickoff.md`. |
| Grok Bot | Background checks. Paste `ai-engine/prompts/11-grok-bot-routines.md`. It must not edit the repo, post, or deploy. |

## Where the kit lives

| File | What it is for |
|---|---|
| `AGENTS.md` | Short rules every AI tool follows |
| `CLAUDE.md` | The full project rule book (already here; the top now points at this kit) |
| `.cursor/rules/` | Rules Cursor always applies |
| `.claude/` | Claude Code denies, the file hook, `/handoff`, `/review-pr`, and the reviewer |
| `ai-engine/PROJECT-BRIEF.md` | What this project is, in one place |
| `ai-engine/HANDOFF.md` | Where we left off, how to run it, open work |
| `ai-engine/TASKS.md` | The finish list |
| `ai-engine/ROADMAP.md` | Phases, built on the 7 Dec 2026 plan |
| `ai-engine/LESSONS-LEARNED.md` | Lessons count only after you sign them |
| `ai-engine/NEXT-CHATS.md` | The first chats to start, in order |
| `ai-engine/prompts/` | Copy-paste prompts for each step |
| `ai-engine/diagrams/architecture.md` | How the sites, wallets and chain fit |

The public security page stays at `SECURITY.md` in the repo root. The AI rules are `ai-engine/SECURITY.md`. Both matter.

Never put a real key, seed phrase or `.env` value in any of these files. Optional PC-only names are listed in `.env.example`.
