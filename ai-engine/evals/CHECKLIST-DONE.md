# Definition of done

Every code task must pass this list before a pull request is opened.

- [ ] It does what that task in `ai-engine/TASKS.md` says, and nothing extra
- [ ] `npm test` passes
- [ ] New behaviour has a test. A bug has a regression test
- [ ] A page or contract change names the `npm run test:*` script or `npm run full-check` that passed
- [ ] No secrets, `.env` values, or new wallet or contract addresses in the diff
- [ ] No GitHub Actions, Dependabot or GitLab CI file
- [ ] No mainnet deploy, upload, sign or send
- [ ] The picture book is unchanged unless the task says Carl asked
- [ ] Reviewer (`.claude/agents/reviewer.md` or a fresh chat with `ai-engine/prompts/05-review.md`): no high-severity issues left
- [ ] `ai-engine/CHANGELOG.md`, `ai-engine/AUDIT-LOG.md`, `ai-engine/TASKS.md` and the session note in `ai-engine/HANDOFF.md` are updated
- [ ] Carl can read the diff. He merges. The agent does not

A docs-only task still runs `npm test`, because the secret scan and the link check read Markdown.
