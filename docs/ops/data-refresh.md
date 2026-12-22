# Chain data checks: where they run now

On 2026-12-10 GitHub restricted Carl's account. GitHub's answer named Actions used "to interact with 3rd party
websites ... or for general computing purposes". When the repo came back to GitHub (2026-12-12), Carl decided:
**no GitHub Actions at all** ("NO ACTIONS! all the testing gets done here first").

- Tests run in Claude's cloud workspace before a pull request merges (`npm test`, `npm run full-check`).
- Carl's PC runner (site-jobs) tests every new `main` commit and publishes from `scripts/publish-steps.json`, the
  same list `npm run build:pages` uses (audit AB-144).
- Anything that used to be a scheduled job runs on Carl's PC runner against his own nodes, in its own lane when it
  needs one (Carl, 2026-12-12), or by hand.

`tests/no-ci.test.js` fails if `.github/workflows/`, `.github/dependabot.yml` or `.gitlab-ci.yml` comes back.

## What the pages do meanwhile

Every page still works. Each one reads the chain **from the visitor's own browser**, or shows the data file kept in
this repo together with its date:

| Page | Without the old timer |
|---|---|
| Health board, public node list | checks the nodes from the browser (it always could) |
| Mana calculator | measures from the browser |
| Pool depth | reads the pools from the browser; no history chart until data is published again |
| Chain memory, New on Koinos, same-name tokens, AI facts | the repo's copy (`tools/chain-memory/data/mainnet`), dated |
| Every token, graded | the repo's list; grades come back when the grading runs again (below) |
| This week on Koinos | shows "no data yet" until the file is published again |
| Egg hunt | the repo's egg list |
| Upgrade watcher, token list, known contracts, ABI registry, names, price feed, burn rewards | the checked files in the repo |

## The checks that used to run on a timer, and where they go

Each command is read only: nothing is signed or sent. "Carl's node" means running it on Carl's PC against his own
node (`--node http://127.0.0.1:8080` where the command takes it), so it doesn't touch the public nodes.

| Check (old workflow, all deleted) | Command | Where it runs now |
|---|---|---|
| Node health and alert issue (`pages.yml`, hourly) | `npm run health-board -- --out site/health-board/data --rpc-out site/rpc-nodes/data/rpc-nodes.json` | Carl's PC runner, `site` job (every 30 min, before each publish); no alert issues |
| Mana costs (`pages.yml`) | `npm run mana-costs -- --out site/mana-calculator/data` | Carl's PC runner, `site` job (every 30 min, before each publish) |
| Pool depth (`pages.yml`) | `npm run pool-depth -- --out site/pool-depth/data` | Carl's PC runner, `site` job (every 30 min, before each publish) |
| Chain memory refresh (`pages.yml`) | `npm run chain-memory:refresh -- --out <folder>` | Carl's PC runner, `site` job (every 30 min, before each publish) (his own node's memory when present) |
| Token grades (`pages.yml`) | `npm run token-grades -- --grade 20` | Carl's PC runner, `site` job (every 30 min, before each publish), 20 a run |
| Egg hunt eggs (`pages.yml`) | `npm run egg-hunt:eggs` | Carl's PC runner, `site` job (every 30 min, before each publish) |
| This week on Koinos (`pages.yml`) | `npm run this-week -- --out site/this-week/data` | Carl's PC runner, `site` job (every 30 min, before each publish) |
| Governance proposals and issues (`governance.yml`, every 6 hours) | `npm run governance` | By hand for now; a runner lane when Carl wants alerts again |
| Upgrade watcher (`upgrades.yml`, daily) | `npm run upgrades:recheck` | Carl's PC runner, `upgrade-check` job (daily 07:41 UTC) |
| Token list (`token-list.yml`, weekly) | `npm run token-list:recheck`, `npm run token-list:discover` | Carl's node, weekly |
| Known contracts (`known-contracts.yml`) | `npm run known-contracts:recheck` | Carl's node, weekly |
| ABI registry (`abi-registry.yml`) | `npm run abi-registry:recheck` | Carl's node, weekly |
| Names (`names.yml`) | `npm run names:recheck` | Carl's node, weekly |
| Price feed (`twap-price-mainnet.yml`) | `npm run twap-price:check-mainnet` | Carl's node, weekly |
| Burn rewards (`burn-rewards-mainnet.yml`) | `npm run burn-rewards -- --check` | Carl's node, weekly |
| KoinDX pairs list (from PR 262) | `npm run koindx-pairs -- --memory <folder> --out site/known-contracts/koindx-pairs.json` | Carl's node, weekly, by pull request |
| Contract audit code read (`contract-audit.yml`, monthly) | `npm run contract-audit -- build --code <folder>` | Carl's node, monthly |
| Top tokens week prices (new, 2026-12-11) | `node tools/top-tokens/src/cli.js --file data\koinos-tools\top-tokens\snapshots.json` | Carl's PC runner job `koinos-tools/top-tokens`, daily 06:27 UTC, 5-minute cap. The file lives only under `data\` (a fresh code copy can't reset it); `publish.mjs` copies it into `site/top-tokens/snapshots.json` before every publish. The repo's own file stays the empty seed tests use |
| Producer report cards (new, 2026-12-11) | nothing new: the health check above now keeps each check's producers in `history.json` | Same as node health |

Also run by hand, the same way: supporters wall (`npm run supporters-wall`), sponsor spots
(`npm run sponsor-spots -- --issues <file>`), the weekly challenge target (`npm run weekly-challenge`, after This week)
and the weekly social posts (`npm run auto-post`): none of them has a GitHub workflow.

## Saved data that nothing refreshes (checked 2026-12-22)

Compared with the runner's `publish.mjs` (the copy from 2026-12-12) and `scripts/publish-steps.json`:

| Page | File | What people see meanwhile |
|---|---|---|
| Report a scam | `site/report-scam/reports.json` | Only a hand-made `npm run build:pages` runs `scam-reports`; the runner does not. A report confirmed on GitHub (label `scam-confirmed`) does not appear on the page |
| Tip jar, supporters wall | `site/tip-jar/supporters.json` | Empty until someone runs `npm run supporters-wall`, so a tip never shows |
| Weekly challenge | `site/weekly-challenge/data/challenge.json` | Never written. The page works the goal out itself, but past weeks stay empty |
| Sponsor spots | `site/sponsor-spots/spots.json` | Nothing to refresh while bookings are closed (no price set) |
| Known contracts, KoinDX pairs, token list, ABI registry, price feed pools | `mainnet.json`, `koindx-pairs.json`, `registry.json` | The checked files of 2026-12-05 to 2026-12-16, dated on the page. The weekly rechecks in the table above have no runner job: run them by hand |

The first three need one step each in the runner's `publish.mjs` (Carl's PC, with his OK): `scam-reports --github
--keep-on-fail`, `supporters-wall --out site/tip-jar/supporters.json`, and after This week `weekly-challenge --out
site/weekly-challenge/data` with the published file as `--previous`.

The runner starts each step without npm, so it only accepts scripts of the form `node <file> ...` in `package.json` and
skips any other: `tests/runner-steps.test.js` keeps the ones it runs that way.

## Why these two places

- **Cloudflare Worker with a Cron Trigger** (Carl already hosts sites on Cloudflare). The free plan allows 5 cron
  triggers per account, 50 subrequests and 10 ms of CPU per run, and 100,000 requests a day
  ([limits](https://developers.cloudflare.com/workers/platform/limits/)). That fits the small checks (health,
  governance, upgrades, pool depth), which make a few dozen node calls and little math. It does not fit the big
  ones (chain memory, This week, token grades), which read thousands of blocks. The Worker would keep its result
  in Cloudflare storage and serve it as JSON; pages would then fetch that address (a CSP change per page).
- **Carl's node, by hand**: the big reads run fastest and cheapest against his own node. The result comes into the
  repo as a pull request, tested like any other change. This needs Carl to run one line now and then,
  so it is planned as one command (`npm run data-refresh`, not built yet) that runs them all and opens nothing
  on its own.

Carl chose his PC runner (2026-12-12); see the table above for what runs there now.

## Before you add a scheduled job

There are no workflows. A job that reads a node, runs on a timer or posts somewhere goes on Carl's PC runner (site-jobs,
its own lane if it is long), with his OK, never on GitHub or GitLab.

## Not changed here: workflows people copy into their OWN repositories

The event alert recipes (`tools/event-recipes`; their page was taken off the site on 2026-12-16) and the New on Koinos email recipe hand
people a GitHub workflow that reads a Koinos node on a timer, to run in their own account. Under the same terms
that could put their accounts at risk too. These need a decision (warn on the page, or offer a non-GitHub way):
see the open question for Carl.
