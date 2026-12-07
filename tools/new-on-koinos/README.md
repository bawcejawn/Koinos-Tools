# New on Koinos

Everything new on Koinos mainnet, day by day: new tokens, new contracts and upgrades, each in plain words, with
who made it, its grade when it is a token, and warning signs. Plus a free daily email alert. Roadmap item 65.
Page: https://bawcejawn.github.io/Koinos-Tools/new-on-koinos/

## How it works

- `src/cli.js` (`npm run new-on-koinos`, no network) reads chain memory (`tools/chain-memory`) and this site's
  own files: known contracts, the verified token list, the contract audit, same-name tokens and the token grades.
  It writes the last 30 days of uploads (at most 500) to `site/new-on-koinos/new.json` (`koinos-new-on-chain/1`).
  The Pages build runs it every 30 minutes, right after the chain memory refresh and the token grades.
- `src/new-on-koinos.js` (browser-safe): the list builder, its check (`validateNewList`), and what the page does
  with it. Kinds: `token`, `contract`, `pool` (a KoinDX pool share) and `upgrade` (a new upload to an existing
  contract). Warning signs: a name another token already uses, the name of a coin from another chain, code no
  other contract runs that nobody has checked, a maker wallet that never made anything before, a maker that made
  10 or more contracts, and a D or F grade.
- Times: the chain memory refresh now keeps each new upload's block time (`time` in `uploads.jsonl`). Uploads from
  the first scan have none, so their time is estimated at one block every 3 seconds and shown as "about".
- Text from the chain (token names, symbols) is cleaned: printable, no markup characters, short. The page shows it
  as text only; the email alert puts it in a GitHub issue.
- The page and the alert read only `new.json`. Nothing reads the chain from the browser, signs or sends.
- The email alert is a GitHub Actions workflow people paste into their own repository: once a day it reads
  `new.json` with `curl` and `jq` and opens an issue (GitHub emails it) when something new appeared.

## Tests

- `npm test`: the rules (`test/new-on-koinos.test.js`, including the email alert script run against a list where
  bash and jq exist) and the page's safety checks (`test/site.test.js`).
- `npm run test:new-on-koinos` (Playwright's Chromium): the page in a real browser with a known list.
