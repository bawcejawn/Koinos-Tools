# Running two agents at once (worktrees)

A git worktree is a second folder of this repo on its own branch. Two agents, two folders, so they do not edit the same files.

Use one only when two tasks in `ai-engine/TASKS.md` do not share `needs:` and do not touch the same files.

## Safe pairs

- T1 (`site/assets/registry.js`, `tests/registry.test.js`) and T2 (`site/index.html`) can run together.
- T4 (`README.md` wording only) can run beside T1 or T2.
- T3 also edits `site/index.html`. Wait until T2 is merged.

## Do not split these

- Two tasks that both edit `site/tools.json`, `site/assets/shell.js`, `site/assets/wallet.js` or `package.json`.
- Anything in `site/book/` or `tools/book-*`. One person: Carl.
- A contract task and a page task for the same tool. One branch.

## How (PowerShell)

From the repo folder:

~~~powershell
git worktree add ..\Koinos-Tools-t1 -b cursor/hub-count-378c
cd ..\Koinos-Tools-t1
npm ci
~~~

Open that folder in a second Cursor window. When the task is done, that agent opens a pull request. You merge. Then:

~~~powershell
cd C:\path\to\Koinos-Tools
git worktree remove ..\Koinos-Tools-t1
~~~

Claude Code can make a worktree too: `claude --worktree hub-count`. It still may not push or merge (`.claude/settings.json`).

Branch names for new work follow whatever Carl asked in that chat. This kit's own branch is `ai-engine-setup` because he asked for that name. Do not reuse it.
