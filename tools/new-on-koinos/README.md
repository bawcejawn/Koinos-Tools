# New on Koinos

Everything new on Koinos mainnet, day by day: new tokens, new contracts and upgrades, each in plain words, with
who made it, its grade when it is a token, and warning signs. Plus a free daily email alert. Roadmap item 65.
Page: https://koinos-tools.pages.dev/new-on-koinos/

## How it works

- `src/cli.js` (`npm run new-on-koinos`, no network) reads chain memory (`tools/chain-memory`) and this site's
  own files: known contracts, the verified token list, the contract audit, same-name tokens and the token grades.
  It writes the last 30 days of uploads (at most 500) to `site/new-on-koinos/new.json` (`koinos-new-on-chain/1`).
  Each publish runs it, right after the chain memory refresh and the token grades.
- `src/new-on-koinos.js` (browser-safe): the list builder, its check (`validateNewList`), and what the page does
  with it. Kinds: `token`, `contract`, `pool` (a KoinDX pool share) and `upgrade` (a new upload to an existing
  contract). Warning signs: a name another token already uses, the name of a coin from another chain, code no
  other contract runs that nobody has checked, a maker wallet that never made anything before, and a D or F grade.
  A maker with 10 or more contracts is a plain fact on the card (known makers have many), never a warning.
- Times: the chain memory refresh now keeps each new upload's block time (`time` in `uploads.jsonl`). Uploads from
  the first scan have none, so their time is estimated at one block every 3 seconds and shown as "about".
- Text from the chain (token names, symbols) is cleaned: printable, no markup characters, short. The page shows it
  as text only.
- The page reads only `new.json`. Nothing reads the chain from the browser, signs or sends.
- No email alerts: the old recipe ran on a timer in people's own GitHub accounts and was taken down (2026-12-10).
  The page offers the RSS feed.

## Tests

- `npm test`: the rules (`test/new-on-koinos.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:new-on-koinos` (Playwright's Chromium): the page in a real browser with a known list.
