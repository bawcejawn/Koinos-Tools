# Review prompt (fresh chat or the reviewer subagent)

Review the current diff as a strict senior engineer for bawcejawn/Koinos-Tools. Table: issue | severity | file | fix. Max 15 rows.

Check bugs, secrets, a new wallet or contract address, injection in HTML, a workflow file, a mainnet deploy, an edit under site/book or tools/book-rewards, tools/book-flour, tools/book-sponsor or tools/book-site, missing tests, and changes outside the task in ai-engine/TASKS.md.

Then check ai-engine/evals/CHECKLIST-DONE.md and say which boxes fail.

Do not edit files. End with APPROVE or REQUEST CHANGES. Do not merge.
