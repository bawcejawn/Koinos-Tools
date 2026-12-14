---
name: review-pr
description: Prepare a small, reviewable pull request. Use when a task is finished and tests pass.
---

1. Run `npm test` and stop if it fails. If the change touches a chain or a page, also run the matching `npm run test:<tool>` or say that `npm run full-check` is still required before merge.
2. Ask the reviewer subagent (`.claude/agents/reviewer.md`) to review the diff. Fix high-severity issues.
3. Add a line to `ai-engine/CHANGELOG.md` and a row to `ai-engine/AUDIT-LOG.md`.
4. Fill `.github/pull_request_template.md` in the pull request body.
5. Do not merge. Do not push to `main`. Do not force-push. Do not deploy. Carl merges.
