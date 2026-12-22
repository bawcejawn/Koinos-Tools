# Weekly challenge

One shared goal each week for the whole community, like 300 wallets sending something, with a progress bar counted from mainnet blocks.
Page: https://koinos-tools.pages.dev/weekly-challenge/

## How it works

- `src/weekly-challenge.js`: pure functions, no network. Six goals take turns week by week (`GOALS`: wallets, A Few
  Pools moves, transactions, @name moves, KoinDX swaps, different contracts). `progress` counts the week from
  This week on Koinos's file (`site/this-week/data/week.json`, irreversible mainnet blocks, refreshed every 30 minutes).
  `paceOf` says whether the bar is ahead of or behind an even pace for the week.
- `setChallenge` (run by `src/cli.js`, `npm run weekly-challenge`, in the Pages build after This week on Koinos):
  keeps the published `challenge.json` during a week; on a new week it saves last week's result (last 12 kept) and
  sets the target once: last week's count + 10%, rounded to two leading digits, never below the goal's floor.
  The build skips the step when the earlier file can't be read (anything but a 404), so an outage never moves a target.
- Honest limits: week.json keeps the busiest 100 contracts and up to 5,000 paying wallets per day, so a very busy day
  can count low, never high. Days week.json no longer has (over 9 days old) count as nothing.
- The page reads only those two files from this site: no node, no wallet, nothing signed or saved.

## Tests

- `npm test`: the rules (`test/weekly-challenge.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:weekly-challenge` (Playwright's Chromium): the page in a real browser, with known files: goal, bar, help buttons, past weeks, a missing file (the goal and its buttons still show, with no made-up count).
