# Audit log — Koinos Tools

One row per meaningful change or review. This file started 2026-12-14. Older proof is git history and `docs/mainnet-readiness.md`.

| Date | Change / PR | Done by | Reviewed by | Tests | Notes |
|---|---|---|---|---|---|
| 2026-12-14 | AI engine kit on branch `ai-engine-setup` | Cursor agent | Carl (not yet) | `npm test`: 3962 pass, 0 fail, 13 skipped | Docs and agent config only. No app code, no contracts, no book edits, no deploy. |
| 2026-12-13 | PR 270 merged: escrow and cross-chain audit follow-ups, step 3 and AB-154 | Earlier coding agent | Review notes in the commits | Claimed in that PR. Not re-run for this kit. | Code is on `main` at `c716484`. Not a mainnet upload. |
| 2026-12-12 | Actions removed. Sites stay on Cloudflare Pages. Tests move to the cloud workspace and Carl's PC. | Carl's decision, PR 266 area | Carl | `tests/no-ci.test.js` guards it | Do not add workflows back. |
| 2026-12-06 to 2026-12-11 | Contract stress tests and independent reviews | Several reviewers | Written up in `docs/mainnet-readiness.md` | Local chain only | Book tokens and sponsor, and escrow version 1, went to mainnet later. Carl did those uploads. Other contracts in that doc are still waiting on him. |

## What the 2026-12-14 read found (no secret values)

- Root `SECURITY.md` names the three in-browser key holders and forbids a public bug report.
- `.gitignore` already ignores `.env`, `.env.*`, `*.key`, `*.pem`, `*.wif`, `wallet*.json`, `keys/` and `secrets/`. This kit adds `!.env.example` and `.claude/settings.local.json`.
- No `.github/workflows/` directory. Issue templates only.
- `npm test` includes a secret scan for private keys, seed-shaped quotes, GitHub tokens and `sk-` keys.
- Pocket Signer, the book guest wallet and gift links are the only key holders, by design.

## AI use statement

This project uses Cursor, Claude Code and Grok Bot. Carl reviews and merges. Agents do not deploy and do not merge.
