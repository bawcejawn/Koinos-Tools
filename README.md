# Koinos Tools

Free, open tools and standards for the whole [Koinos](https://koinos.io) community.
MIT licensed: anyone may use, copy and build on everything here.

**Website:** https://bawcejawn.github.io/Koinos-Tools/ (one hub page that links to every tool's page)

The first users are two community projects, [A Few Pools](https://afewpools.com) and Knode Games,
but every tool and standard here is meant for any wallet, dapp or node operator.

## Safety promises

- No page or script here ever asks for a private key or seed phrase.
- Anything that sends a transaction is signed in your own wallet, never by this code.
- All development and testing happens on a local test chain, never on mainnet.
- Every change has tests, and anything that builds transactions gets an independent review.

## Roadmap

Built in this order, one pull request each. For each one we first check what the community
already has, and link to it or build on it rather than copy it.

| Order | # | Item | Kind | Status |
|---|---|---|---|---|
| 0 | – | Repo setup: README, rules, tests, CI, website hub | setup | done |
| 1 | 12 | Local test chain kit: one command starts a private Koinos test chain (Windows friendly) with test tokens. [Guide](https://bawcejawn.github.io/Koinos-Tools/local-chain/), [code](tools/local-chain/) | tool | live |
| 2 | 11 | koilib fixes: a timeout on node calls and better mana estimates, then offered upstream. [Guide](https://bawcejawn.github.io/Koinos-Tools/koilib-fixes/), [code](tools/koilib-fixes/) | tool | live |
| 3 | 3 | Allowance checker and revoke: see and cancel KCS-4 allowances a wallet has given, signing in your own wallet. [Page](https://bawcejawn.github.io/Koinos-Tools/allowances/), [code](tools/allowances/) | tool | live |
| 4 | 1 | Contract source verification: link a contract's code fingerprint to its public source and build settings | tool | planned |
| 5 | 2 | Verified token list and look-alikes: an open file and standard any wallet or dapp can read | standard | planned |
| 6 | 14 | Open price feed standard (TWAP): how contracts read a fair, time-weighted price from DEX pools | standard | planned |
| 7 | 13 | Shared swap and quote standard: routing across KoinDX, order books and other pools | standard | planned |
| 8 | 5 | Upgrade transparency: a standard plus a page listing pending contract upgrades | standard | planned |
| 9 | 16 | Block producer and node health board: a free browser page with alerts | tool | planned |
| 10 | 18 | Research: faster back-to-back transactions: a design and a local chain test | research | planned |

The same list drives the website: it lives in [`site/tools.json`](site/tools.json), and a test
checks that this table and that file agree.

## Related community work

- [koinos/koinos](https://github.com/koinos/koinos): official Docker setup for running a Koinos node.
- [local-koinos](https://github.com/roaminro/local-koinos): Roamin's local devnet tool; our local chain kit builds on it.
- [koinos/koinos-contract-standards](https://github.com/koinos/koinos-contract-standards): the official KCS standards (KCS-4 tokens and others).
- [koilib](https://www.npmjs.com/package/koilib): the main JavaScript library for Koinos.
- [docs.koinos.io/resources](https://docs.koinos.io/resources): the official list of community resources.

## Folder layout

| Folder | What goes there |
|---|---|
| `site/` | The website (GitHub Pages). `site/index.html` is the hub; each tool gets its own folder, like `site/allowances/`. |
| `tools/` | Code for each tool, one folder per tool. |
| `standards/` | Written standards, one folder per standard. |
| `docs/` | How-to guides and research notes. |
| `scripts/` | Helper scripts (secret check, local preview). |
| `tests/` | Tests for the repo itself. Each tool keeps its own tests next to its code. |

## For developers

You need [Node.js](https://nodejs.org) 22 or newer. The local test chain also needs
[Docker Desktop](https://www.docker.com/products/docker-desktop/).

```sh
npm ci                # install the pinned dependencies (once)
npm test              # run every test (also scans the repo for secrets)
npm run check-secrets # only the secret scan
npm run serve         # preview the website at http://localhost:8080
npm run chain         # start the local test chain (see tools/local-chain/)
npm run test:chain    # end-to-end test of the local chain (needs Docker)
npm run test:allowances # allowance checker end to end, with a browser test (needs Docker)
npm run build:site    # copy koilib, kondor-js and tool code into site/lib/ (serve does this too)
```

On Windows, step by step:

1. Install Node.js: go to https://nodejs.org, click the **LTS** download button, open the
   downloaded file and click **Next** until it finishes.
2. On this repo's GitHub page, click the green **Code** button, then **Download ZIP**.
   Right-click the ZIP in your Downloads folder and choose **Extract All…**, then **Extract**.
3. Open the extracted folder, click the address bar at the top of the window, type `cmd`
   and press **Enter**. A black command window opens in that folder.
4. Type `npm ci` and press **Enter** (only the first time). It installs the pinned libraries.
5. Type `npm test` and press **Enter**. You should see `pass` lines and `fail 0` at the end.
6. Type `npm run serve` and press **Enter**, then open http://localhost:8080 in your browser
   to see the website. Press **Ctrl+C** in the command window to stop it.

Every pull request runs the same tests on Windows and Linux with GitHub Actions (free for
public repos). Each merge to `main` republishes the website.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first,
and report security problems as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
