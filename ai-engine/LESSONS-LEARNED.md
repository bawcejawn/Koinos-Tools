# Lessons learned — Koinos Tools

A lesson in Approved is a rule. The AI may only write under Proposed. Carl moves a lesson to Approved by signing it (his name and the date on that line). Until he signs, the lesson does not count. Rejected stays so the same idea is not proposed again.

Keep Approved under 40 lines. Carl can prune it when it gets long.

## Approved

None yet. The project rules in `CLAUDE.md` and `AGENTS.md` already apply. They are not "lessons" and they do not need a signature to stay in force.

Signed gate: Carl writes `Approved by Carl Padavano, YYYY-MM-DD` on a lesson when he moves it here.

## Proposed (not active until Carl signs)

- Run `npm test` after every code step, and name the extra `npm run test:*` or `npm run full-check` run when the change touches a page or a contract. The fast suite does not run `*.e2e.js`, so a green `npm test` can still miss a chain break. (Proposed 2026-12-14)
- When a cursor pull request was closed without merge, check `main` for the same behaviour before rebuilding it. On 2026-12-14, pull requests 139, 140, 141, 143, 144, 145 and 147 were already on `main` under later work. (Proposed 2026-12-14)
- The hub headline and the "Showing all" line are different counts on purpose in the code today (94 tools vs 85 family cards). Any change to `site/assets/families.js` or `toolTotals` must update both, plus a test. (Proposed 2026-12-14)

## Rejected (do not propose these again)

- Turn GitHub Actions back on so tests run in the cloud. Carl turned them off on 2026-12-12 after GitHub suspended the account over Actions. Tests stay in the cloud workspace before merge and on his PC before publish. (Recorded 2026-12-14 from `CLAUDE.md`)
- Let an AI session edit the picture book, its tokens, or its sponsor so the book "uses" BUN and FLOUR. He is handling the book. The real-claim switch in `site/book/real.js` is already set. (Recorded 2026-12-14 from Carl's takeover note)
- Deploy, upload or vote on Koinos mainnet from an agent, including "just the contract Carl already approved". He signs mainnet himself. (Recorded 2026-12-14 from `CLAUDE.md`)
- Rebuild Share cards, the morning page, or Koinos Wrapped. He removed those rows. (Recorded 2026-12-14 from `site/tools.json`)
