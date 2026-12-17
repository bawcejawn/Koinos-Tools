# Event alert recipes

>  **Taken off the site (2026-12-16, Carl's choice).** These recipes run on a timer in the person's own GitHub account,
> which GitHub does not allow (it closed Carl's account for that kind of job). They were paused on 2026-12-10, and on
> 2026-12-16 the page was removed (roadmap items 26 and 75 are "removed"). Only the code and the command line
> (`npm run event-alert`) are left. Don't point anyone at them until alerts have a home that needs no GitHub timer.

Get an email when something happens on Koinos, for free, with GitHub. Each alert is a small
scheduled workflow in **your own** GitHub repository that runs this repo's GitHub Action every hour.
When it finds something, it opens an issue in that repository, and GitHub emails you.

- **Action:** [`action.yml`](action.yml), used as `bawcejawn/Koinos-Tools/tools/event-recipes@<commit>`
- **Code:** [`src/recipes.js`](src/recipes.js) (the checks, read only),
  [`src/github.js`](src/github.js) (alert issues), [`src/run.js`](src/run.js) (runs one check),
  [`src/workflow.js`](src/workflow.js) (makes the workflow file).

READ ONLY on the chain: it never signs or sends a transaction and needs no keys. The only thing it
writes is the alert issue, in the repository that runs it, with the short-lived token GitHub gives
each run (`permissions: issues: write`).

## Recipes

| Recipe | Tells you when | Settings |
|---|---|---|
| `activity` | any transaction touches the address | `hours` (look back, default 2) |
| `transfers` | the address sends or receives tokens | `direction` (in/out/any), `token`, `min-amount`, `hours` |
| `approvals` | the address gives a new spending approval (not cancels, not approvals others give it), with a link to cancel it (item 75) | `token` (one or any), `hours` |
| `code-changed` | a contract runs code other than the fingerprint you know | `code-sha256` |
| `producer-quiet` | a producer made no block in the last hours | `hours` (1 to 4) |
| `balance-below` | a token balance (KOIN by default) is lower than an amount | `token`, `below` |
| `mana-below` | Mana is lower than an amount | `below` |

Every recipe also takes `address`, `name`, `node` (default `https://api.koinos.io`) and `alert`:
`issue` (default), `fail` (the run fails, so GitHub emails whoever last edited the workflow) or
`print` (only prints).

**Event** recipes (`activity`, `transfers`) look back 2 hours on an hourly schedule, so a late run
misses nothing; each reported item leaves a hidden marker in the issue, so nothing is reported twice,
even after you close the issue. **Condition** recipes keep one issue open while the problem lasts,
and close it with an "All clear" comment when it is over.

## Example workflow

The page fills this in, pinned to the exact commit it was published from:

```yaml
name: 'Koinos alert - My wallet'
on:
  schedule:
    - cron: '17 * * * *'
  workflow_dispatch:
permissions:
  issues: write
jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: bawcejawn/Koinos-Tools/tools/event-recipes@<40-letter commit id>
        with:
          recipe: 'transfers'
          address: '1...'
          direction: 'in'
```

Pinning to a commit means the code that runs in your repository only changes when you change that
line. Public repositories have free, unlimited Actions minutes. GitHub pauses scheduled workflows in
a repository with no activity for 60 days (it emails you first).

## Try a recipe on your computer

```sh
npm run event-alert -- --recipe transfers --address 1... --direction in --hours 24
```

It only prints (no GitHub needed).

## Where it came from

The idea of a free scheduled Action that reads public data and opens an issue comes from A Few
Pools' alert workflows and Knode Games' watcher (ideas only, no code). It reuses this repo's own
readers: the health board (blocks, producers), token holders (token details and balances) and upgrade
transparency (code fingerprints).

## Tests

- `npm test` runs [`test/`](test/): each recipe against a stand-in node, alert issues against a
  stand-in GitHub (opened once, never twice, closed when clear), the workflow maker (pinned, quoted,
  nothing typed can add a step), and the action file (inputs only as environment variables).
- `npm run test:event-recipes` (needs Docker): real transfers on a local chain, every recipe, issues,
  then the page in a real browser.
- CI also runs the real Action on GitHub against mainnet in `print` mode (read only).
