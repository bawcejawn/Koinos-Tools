# Report a scam

## Item 71: Report a scam

**Real-world use.** Someone loses coins to a fake airdrop token, a drainer contract or a fake website and wants to warn
everyone. Anyone about to send to an address, approve a token or open a site wants to know if it was already reported.
App and bot makers want one open list they can read to warn their own users.

**What exists (checked 2026-12-08).** Warnings are posted in the Koinos Telegram and Discord chats, where they scroll
away and no tool can read them. docs.koinos.io/resources, npm and the GitHub topic `koinos` have no scam list or report
form. Our own [token list](../../site/token-list/) already lists known copies of real tokens (`lookalikes`), and the
[official links](../../tools/official-links/) list (item 70) catches fake sites that copy a known project. Neither takes
reports from people. Outside Koinos, wallets use shared block lists (for example MetaMask's open phishing list on
GitHub), which is the model here: a public, checked list in a repo, read by tools. No code is copied from any of them.

**How it is built.**
- Reports are GitHub issues made with `.github/ISSUE_TEMPLATE/scam-report.yml` (free, public, and needs no server).
  The page builds a link that opens the form with the kind, address or site and reason already filled in.
- Nothing is published until a maintainer adds the label `scam-confirmed` (`scam-rejected` always wins). Only the kind,
  the cleaned address or bare site name, the reason from the form's fixed list and the issue number are copied: the
  reporter's own words never are, so a report cannot put a key, a link or rude words on the site.
- The Pages build reads the confirmed issues with the read-only `gh api` and writes `site/report-scam/reports.json`
  (standard `koinos-scam-reports/1`) with `npm run scam-reports`. The oldest report of a target wins.
- The wallet scanner and the address check read the same file through `SITE_FILES.scamReports`: a reported allowance
  spender, held token, used contract or the wallet itself is a red finding. The file is checked first
  (`validateReports`); a damaged file is left out and named, never trusted. Reports are for Koinos mainnet only.
- The page reads only its own `reports.json` (CSP `connect-src 'self'`) and opens GitHub with `noopener`.

## Item 74: Same code as a known scam

An upgrade of the wallet scanner, built on item 71's checked reports and the code audit's fingerprints.

- **Prior art:** none on Koinos. On other chains, scanners such as Token Sniffer and De.Fi flag "same code as a
  known scam" by bytecode similarity. We match exact code fingerprints only (sha256 of the uploaded code), which
  gives no false matches from similar code, at the cost of missing scams that changed one byte.
- **Why not every copy:** most Koinos tokens run a few shared templates (the chain memory has 329 code families;
  the top ones have hundreds of members). A scam that used a standard template says nothing about the others, so
  code run by more than 25 contracts (`SAME_CODE_MAX_MEMBERS`), or code the audit knows as a named project, is
  never used for this warning.
- **Wording:** "Same code does not prove the same people are behind it, but treat it with care." A spender
  running the code is red (cancel the allowance), a token held or contract used is amber. The reported address
  itself keeps its own, clearer report line.
- **Code:** `scamCodeIndex`, `sameCodeReport`, `sameCodeLine` in `tools/report-scam/src/report-scam.js`; findings
  of kind `same-code` in `tools/wallet-scanner/src/scanner.js`.
