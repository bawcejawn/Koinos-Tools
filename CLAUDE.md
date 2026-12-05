# Rules for Claude in this repo

This repo (github.com/bawcejawn/Koinos-Tools) is **public** and MIT licensed. It holds free tools
and standards for the whole Koinos community. Its owner is Carl (`bawcejawn`), a beginner on
Windows.

## Hard rules (never break these)

1. **Branches and merging.** Push only to `claude/*` branches, and change `main` only by merging a
   pull request. Never push directly to `main`, never force-push, never rewrite published history.
   Carl has allowed Claude to merge its own pull requests, but only after:
   - CI is green on every job,
   - Claude has audited the full diff (see "Audit before every merge" below), and
   - for anything that builds, signs or sends transactions, an **independent review** (a separate
     reviewer that did not write the code) has passed, and its findings are fixed.
2. **No secrets, ever.** Never read, ask for or handle private keys, seed phrases, passwords or
   access tokens, including test-chain keys typed by a person. Commit nothing private: the repo
   is public. Test keys must be generated at run time or come from the local chain's published
   dev defaults, and must never be real mainnet keys. `npm test` scans every file for secrets.
3. **No spending.** Use only free resources (GitHub Actions on a public repo, GitHub Pages, free
   public data). Ask Carl before anything that costs money: paid services, servers, API plans.
4. **No mainnet actions.** Never sign, send, upload, deploy or vote on Koinos mainnet. Reading
   public mainnet data is fine. Anything that writes goes to a local test chain only. Carl does
   anything on mainnet himself.
5. **Every change has tests.** No pull request without tests for what it changes. CI must run them.

## How work is done

- Build order and status live in `README.md` (roadmap) and `site/tools.json`. Keep both in sync;
  a test enforces it. One pull request per roadmap item.
- Before building an item, check whether something like it already exists in the Koinos community
  (official repos, docs.koinos.io/resources, npm, GitHub topic `koinos`). Say what was found, and
  link to or build on it instead of copying.
- Never change Carl's other repos from here. `bawcejawn/A-Few-Pools` and `bawcejawn/KnodeGames2`
  may be read as examples only.
- After each pull request is merged, stop and report to Carl in plain words.
- When Carl needs to do something, give numbered, click-by-click steps in plain words, written for
  Windows.

## Audit before every merge

Check, and fix anything found, before merging:

- The diff contains only what the pull request says, and nothing private.
- Tests cover the new behaviour, including failure cases, and pass on Windows and Linux in CI.
- Web pages: all text shown from chain or user data is escaped; no key or seed input fields;
  transactions are signed only in the user's wallet; no third-party scripts beyond what the tool
  needs, pinned to an exact version.
- Transaction-building code: the independent review passed, amounts and units (satoshi vs KOIN)
  are checked, and every test ran on the local test chain only.
- README, `site/tools.json` and docs are updated.

## Commands

```sh
npm test              # all tests, including the secret scan
npm run check-secrets # secret scan only
npm run serve         # preview site/ at http://localhost:8080
```

Node 22 or newer. Tests use Node's built-in test runner (`node --test`), so a new test file only
needs to end in `.test.js`.

## Layout

- `site/` website served by GitHub Pages; `site/index.html` is the hub, one folder per tool page.
- `tools/<id>/` tool code and its tests. `standards/<id>/` written standards. `docs/` guides.
- `scripts/` helper scripts. `tests/` repo-level tests.
- `.github/workflows/ci.yml` tests on every pull request; `pages.yml` publishes `site/` from `main`.
