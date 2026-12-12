# Report a scam

A simple GitHub form to report a scam token, contract, wallet or site, and an open list of the reports we checked.
Checked reports show as red warnings in the wallet scanner and the address check.
Page: https://koinos-tools.pages.dev/report-scam/

## How it works

- People report with a GitHub issue form (`.github/ISSUE_TEMPLATE/scam-report.yml`). The page opens it filled in.
- A maintainer checks each report and adds the label `scam-confirmed` (or `scam-rejected`).
- `src/report-scam.js` turns confirmed issues into `site/report-scam/reports.json` (`koinos-scam-reports/1`): only the
  kind, the address or bare site name, the reason from the form's fixed list and the issue number. Never the reporter's
  own words. `validateReports` checks a file before any tool trusts it.
- `src/cli.js` (`npm run scam-reports -- --github --keep-on-fail`) is what `npm run build:pages` runs: it reads the
  confirmed issues from GitHub's public issues API (read only, no token; audit AB-143) and keeps the old file if GitHub
  can't be read. `--issues <file.json>` builds from a saved list instead (no network).
- No chain reads, no keys, nothing signed or sent.

## Tests

- `npm test`: the rules (`test/report-scam.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:report-scam` (Playwright's Chromium): the page in a real browser: the list, search, the filled-in form link,
  a tampered list refused.
