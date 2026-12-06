# Koinos Tools

Free, open tools and standards for the whole [Koinos](https://koinos.io) community.
MIT licensed: anyone may use, copy and build on everything here.

**Website:** https://bawcejawn.github.io/Koinos-Tools/ (one hub page that links to every tool's page)

**New to crypto?** Read the picture book [Sam's Big Koinos Day](https://bawcejawn.github.io/Koinos-Tools/book/):
one day of everyday life on a blockchain, with every tool in it, quizzes and toys to play with
([story file](site/book/chapters.js)).

The first users are two community projects, [A Few Pools](https://afewpools.com) and Knode Games,
but every tool and standard here is meant for any wallet, dapp or node operator.

## Safety promises

- No page or script here ever asks for a private key or seed phrase.
- Anything that sends a transaction is signed in your own wallet, never by this code.
- All development and testing happens on a local test chain, never on mainnet.
- Every change has tests, and anything that builds transactions gets an independent review.

## Roadmap

**Visual roadmap:** https://bawcejawn.github.io/Koinos-Tools/roadmap/ (made from the same list, so it is always current)

Built in this order, one pull request each. For each one we first check what the community
already has, and link to it or build on it rather than copy it.

| Order | # | Item | Group | Kind | Status |
|---|---|---|---|---|---|
| 0 | – | Repo setup: README, rules, tests, CI, website hub | – | setup | done |
| 1 | 12 | Local test chain kit: one command starts a private Koinos test chain (Windows friendly) with test tokens. [Guide](https://bawcejawn.github.io/Koinos-Tools/local-chain/), [code](tools/local-chain/) | Developer | tool | live |
| 2 | 11 | koilib fixes: a timeout on node calls and better mana estimates, then offered upstream. [Guide](https://bawcejawn.github.io/Koinos-Tools/koilib-fixes/), [code](tools/koilib-fixes/) | Developer | tool | live |
| 3 | 3 | Allowance checker and revoke: see and cancel KCS-4 allowances a wallet has given, signing in your own wallet. [Page](https://bawcejawn.github.io/Koinos-Tools/allowances/), [code](tools/allowances/) | Wallet | tool | live |
| 4 | 1 | Contract source verification: see whether a contract's code fingerprint matches its public source, rebuilt from scratch. [Page](https://bawcejawn.github.io/Koinos-Tools/source-verification/), [code](tools/source-verification/), [standard](standards/source-verification/) | Developer | tool | live |
| 5 | 2 | Verified token list and look-alikes: the real addresses of Koinos tokens and known copies, as an open file and standard any wallet or dapp can read. [Page](https://bawcejawn.github.io/Koinos-Tools/token-list/), [standard](standards/token-list/), [list file](site/token-list/mainnet.json), [code](tools/token-list/) | Wallet | standard | live |
| 6 | 14 | Open price feed standard (TWAP): how contracts read a fair, time-weighted price from DEX pools. [Page with demo](https://bawcejawn.github.io/Koinos-Tools/twap-price/), [standard](standards/twap-price/), [code](tools/twap-price/) | Trading | standard | live |
| 7 | 13 | Shared swap and quote standard: routing across KoinDX, order books and other pools, with a demo. [Page](https://bawcejawn.github.io/Koinos-Tools/swap-quote/), [standard](standards/swap-quote/), [code](tools/swap-quote/) | Trading | standard | live |
| 8 | 5 | Upgrade transparency: a standard for announcing contract upgrades, plus a page showing what is coming, what changed and who can change it. [Page](https://bawcejawn.github.io/Koinos-Tools/upgrade-transparency/), [standard](standards/upgrade-transparency/), [code](tools/upgrade-transparency/) | Network | standard | live |
| 9 | 16 | Network health: nodes, block producers and the public node list: a free browser page with alerts, checked by GitHub every 30 minutes, plus the ranked node file apps read to fail over (roadmap item 24 is part of it). [Page](https://bawcejawn.github.io/Koinos-Tools/health-board/), [code](tools/health-board/), [node list code](tools/rpc-nodes/), [node list](site/health-board/nodes.json), [ranked file](https://bawcejawn.github.io/Koinos-Tools/rpc-nodes/data/rpc-nodes.json) | Network | tool | live |
| 10 | 18 | Research: faster back-to-back transactions: yes, up to 10 at once; findings, a design and a local chain test. [Page](https://bawcejawn.github.io/Koinos-Tools/fast-tx-research/), [research note](docs/research/fast-back-to-back-transactions.md), [code](tools/fast-tx-research/) | Developer | research | live |
| 11 | 20 | Contract ABI registry: an open list of checked contract ABIs (the names and inputs of each contract's functions), plus the ABI a contract carries on chain. [Page](https://bawcejawn.github.io/Koinos-Tools/abi-registry/), [code](tools/abi-registry/), [standard](standards/abi-registry/), [registry file](site/abi-registry/registry.json) | Developer | tool | live |
| 12 | 19 | Transaction explainer: read in plain words what a transaction will do before you sign it. [Page](https://bawcejawn.github.io/Koinos-Tools/tx-explainer/), [code](tools/tx-explainer/) | Wallet | tool | live |
| 13 | 21 | Wallet safety scanner: risky allowances, unknown contracts and look-alike tokens for any address. [Page](https://bawcejawn.github.io/Koinos-Tools/wallet-scanner/), [code](tools/wallet-scanner/) | Wallet | tool | live |
| 14 | 22 | Mana calculator: how much Mana you have, what actions really cost (measured from mainnet blocks every 30 minutes), and when it refills. [Page](https://bawcejawn.github.io/Koinos-Tools/mana-calculator/), [code](tools/mana-calculator/) | Wallet | tool | live |
| 15 | 23 | Governance tracker: every open governance proposal, what it would change, its stage, votes and dates, with a GitHub issue per proposal. [Page](https://bawcejawn.github.io/Koinos-Tools/governance/), [code](tools/governance/) | Network | tool | live |
| 16 | 25 | Token holders and supply: supply, top holders and spread for any KCS-4 token, read from the chain. [Page](https://bawcejawn.github.io/Koinos-Tools/token-holders/), [code](tools/token-holders/) | Network | tool | live |
| 17 | 26 | Event alert recipes: free GitHub Actions recipes that alert you (issue + email) when something happens on chain. [Page](https://bawcejawn.github.io/Koinos-Tools/event-recipes/), [code](tools/event-recipes/) | Developer | tool | live |
| 18 | 27 | Name lookup and nicknames: look up @names with look-alike warnings, and create your own @name (Koinos Nicknames contract). [Page](https://bawcejawn.github.io/Koinos-Tools/names/), [code](tools/names/) | Wallet | tool | live |
| 19 | 28 | Wallet history in plain words: what happened to any wallet, newest first, in sentences, with links to explorers and a spreadsheet download. [Page](https://bawcejawn.github.io/Koinos-Tools/wallet-history/), [code](tools/wallet-history/) | Wallet | tool | live |
| 20 | 29 | Portfolio: everything one or more wallets hold, valued in KOIN and US dollars from the pools, with what selling would really pay. [Page](https://bawcejawn.github.io/Koinos-Tools/portfolio/), [code](tools/portfolio/) | Wallet | tool | live |
| 21 | 30 | Address book and address safety check: your own labels kept in your browser, and a check of any address or @name before you send (look-alikes, copies, contracts). [Page](https://bawcejawn.github.io/Koinos-Tools/address-book/), [code](tools/address-book/) | Wallet | tool | live |
| 22 | 31 | Airdrop tool: send a token to many wallets from a list or a token's holders; the token must pass our contract checks, and you sign in your own wallet. [Page](https://bawcejawn.github.io/Koinos-Tools/airdrop/), [code](tools/airdrop/) | Network | tool | live |
| 23 | 32 | Token launch templates: start a real token from a checked template, with an optional buy and sell tax (at most 10%, can only go down), fixed supply and a code lock, tried on the local test chain first (not a launchpad). [Page](https://bawcejawn.github.io/Koinos-Tools/token-launch/), [code](tools/token-launch/) | Make your own | tool | live |
| 24 | 33 | Preview before signing, for apps: one line an app adds so users see what a transaction does, in plain words, before their wallet signs it, with Continue and Cancel. [Page](https://bawcejawn.github.io/Koinos-Tools/sign-preview/), [code](tools/sign-preview/) | Developer | tool | live |
| 25 | 34 | Chain memory: every contract ever uploaded, its code family, tokens and upgrade history, as open files; starts when the whole-chain scan is in. | Developer | tool | planned |
| 26 | 35 | Burn and block reward calculator: what burning KOIN and producing blocks (yourself or in a pool) earns, from live chain numbers checked against real blocks. [Page](https://bawcejawn.github.io/Koinos-Tools/burn-rewards/), [code](tools/burn-rewards/) | Network | tool | live |
| 27 | 36 | Contract diff: compare two versions of a contract (or two contracts): code, upgrade rights, size and functions added or removed, from its upload history. [Page](https://bawcejawn.github.io/Koinos-Tools/contract-diff/), [code](tools/contract-diff/) | Developer | tool | live |
| 28 | 37 | Token lock: vesting, staking rewards and liquidity lock: lock tokens until a date or release them bit by bit, pay staking rewards, or lock pool shares so liquidity cannot be pulled. [Page](https://bawcejawn.github.io/Koinos-Tools/token-lock/), [code](tools/token-lock/) | Make your own | tool | live |
| 29 | 38 | 2-of-3 multisig wallet: a shared wallet where any 2 of 3 keys must agree before tokens move. [Page](https://bawcejawn.github.io/Koinos-Tools/multisig/), [code](tools/multisig/) | Make your own | tool | live |
| 30 | 39 | Escrow for OTC and P2P deals: both sides deposit, the swap happens only when both are in, and everyone can take their tokens back after a deadline. [Page](https://bawcejawn.github.io/Koinos-Tools/escrow/), [code](tools/escrow/) | Make your own | tool | live |
| 31 | 40 | DAO voting: proposals token holders vote on with locked tokens, a start, an end and a minimum turnout; built from the A Few Pools votes contract. [Page](https://bawcejawn.github.io/Koinos-Tools/dao-voting/), [code](tools/dao-voting/) | Make your own | tool | live |
| 32 | 41 | Fair sale with a bonding curve: removed from the site on 2026-12-06 at Carl's request (the number stays so later items keep theirs). | Make your own | tool | removed |
| 33 | 42 | Raffle and giveaway with provably fair winners: winners picked from future Koinos blocks, checkable by anyone; based on the WinFairly draw method. [Page](https://bawcejawn.github.io/Koinos-Tools/raffle/), [code](tools/raffle/) | Make your own | tool | live |
| 34 | 43 | Airdrop claims: the sender locks tokens and a list in one shared, code-locked claims contract; anyone types an address to find every airdrop waiting for it and claims it. Each airdrop ends never or on a date, after which unclaimed tokens are locked forever or burned. [Page](https://bawcejawn.github.io/Koinos-Tools/airdrop-claims/), [code](tools/airdrop-claims/) | Network | tool | live |
| 35 | 44 | Cross-chain swaps: trade Koinos tokens for coins on other chains (Ethereum, BNB Chain and more) with hash-time-locked deposits on both sides, so both get paid or both get their coins back; test networks first. [Page](https://bawcejawn.github.io/Koinos-Tools/cross-chain-swap/), [code](tools/cross-chain-swap/) | Trading | tool | live |
| 36 | 45 | Community polls: one wallet, one thumbs up or down, free except Mana and no tokens locked; only the poll owner adds questions, each with a rule fixed before its first vote; later, advisory votes weighted by one token that anyone can recount. A free poll, not a binding token vote. Built from the A Few Pools Roadmap votes contract. [Page](https://bawcejawn.github.io/Koinos-Tools/community-polls/), [code](tools/community-polls/) | Make your own | tool | live |
| 37 | 46 | KoinCity stakes viewer: paste any address to see its KoinCity stakes, rewards and locks (read only), with reward tokens not on the verified list flagged. [Page](https://bawcejawn.github.io/Koinos-Tools/koincity-stakes/), [code](tools/koincity-stakes/) | Wallet | tool | live |
| 38 | 47 | Liquidity positions (Portfolio add-on): A Few Pools and KoinDX pool shares for any address, with "your share now vs if you had just held" (read only). [Page](https://bawcejawn.github.io/Koinos-Tools/liquidity-positions/), [code](tools/liquidity-positions/) | Wallet | tool | live |
| 39 | 48 | Known contracts list: name, address and code fingerprint of the A Few Pools pool, Baskets and votes contracts (more later), as an open file the wallet scanner, upgrade transparency and the ABI registry use to label them. [Page](https://bawcejawn.github.io/Koinos-Tools/known-contracts/), [standard](standards/known-contracts/), [code](tools/known-contracts/) | Developer | standard | live |
| 40 | 49 | KOIN price in US dollars: a median across the deepest KOIN/stablecoin pools on A Few Pools and KoinDX, weighted by liquidity, skipping thin or drained pools, showing which pools fed it (read only). [Page](https://bawcejawn.github.io/Koinos-Tools/koin-usd-price/), [code](tools/koin-usd-price/) | Trading | tool | live |
| 41 | 50 | Swap links and swap box: make an afewpools.com swap link with the tokens and amount filled in, or copy the A Few Pools embed snippet for your own site (links only, no code copied). [Page](https://bawcejawn.github.io/Koinos-Tools/swap-links/), [code](tools/swap-links/) | Trading | tool | live |
| 42 | 51 | Pool depth board: reserves of every KOIN pool on A Few Pools and KoinDX, with a warning when a pool drops sharply, like the KOIN/vUSDT drain on 2-3 Dec 2026 (read only). [Page](https://bawcejawn.github.io/Koinos-Tools/pool-depth/), [code](tools/pool-depth/) | Trading | tool | live |
| 43 | 52 | Token report card: paste any token for one grade (A to F) with plain reasons, made only from checks the hub already has (verified source, token list and look-alikes, owner and upgrade powers, taxes, holder spread, locks, pool depth on A Few Pools first, then KoinDX), plus a Swap on A Few Pools button (read only). [Page](https://bawcejawn.github.io/Koinos-Tools/token-report-card/), [code](tools/token-report-card/) | Trading | tool | live |
| 44 | 53 | Pay me links: make a "Pay 50 KOIN to @name" link or QR code with a note; the payer checks a preview and pays in their own wallet, and the page shows paid or not paid from the chain. Uses the address book and @nicknames. No server. [Page](https://bawcejawn.github.io/Koinos-Tools/pay-links/), [code](tools/pay-links/) | Wallet | tool | live |
| 45 | 54 | Gift links: send KOIN or a token straight to a friend's wallet (address or @name) with a short note; it arrives in the next block, nothing to claim, and their history shows the note. Friend has no wallet yet? Send a gift link they claim later (take it back until then). Part of the Pay me links family. [Page](https://bawcejawn.github.io/Koinos-Tools/gift-links/), [code](tools/gift-links/) | Wallet | tool | live |
| 46 | 55 | Split the bill: a total, a note and who is in give one bill link; each person taps their name and pays their share in their own wallet (as a Pay me link), and the page shows who has paid from the chain. No server. [Page](https://bawcejawn.github.io/Koinos-Tools/split-bill/), [code](tools/split-bill/) | Wallet | tool | live |
| 47 | 56 | Tip jar: one line to paste onto any website (or a Markdown line for a README) shows a tip button; a visitor picks an amount, checks a preview and tips in their own wallet (as a Pay me link). A plain link, no script on your site, no server. [Page](https://bawcejawn.github.io/Koinos-Tools/tip-jar/), [code](tools/tip-jar/) | Wallet | tool | live |
| 48 | 57 | Prove I own this wallet: sign a short message in your own wallet (nothing sent, no Mana) and share the proof as a link; anyone can check it on a verify page. [Page](https://bawcejawn.github.io/Koinos-Tools/wallet-proof/), [code](tools/wallet-proof/) | Wallet | tool | live |

The same list drives the website and its [roadmap page](https://bawcejawn.github.io/Koinos-Tools/roadmap/): it lives in [`site/tools.json`](site/tools.json), and a test
checks that this table and that file agree (order, number, group and status). Every planned item is
listed here as soon as it is planned, and switches to live in the pull request that builds it.
Status is planned, building (a pull request is open) or live. The website shows the tools in five groups (Wallet,
Make your own, Developer, Network, Trading) so the list stays easy to scan as it grows. "Make your own" holds the
no-coding templates: launch a token and the contract templates.

Orders 11 to 18 were added on 2026-12-05. What each one can reuse from A Few Pools, Knode Games and
the wider Koinos community is in [docs/research/new-tools-sources.md](docs/research/new-tools-sources.md).
The ABI registry comes before the transaction explainer because the explainer needs ABIs to put
contract calls into words.

Orders 20 to 28 were added on 2026-12-05 from Carl's second list. From number 28 on, numbers go up
by one with no gaps, in build order. Orders 28 to 33 (numbers 37 to 42) are the contract templates
that follow the token launch template, added on 2026-12-05.

## Related community work

- [koinos/koinos](https://github.com/koinos/koinos): official Docker setup for running a Koinos node.
- [local-koinos](https://github.com/roaminro/local-koinos): Roamin's local devnet tool; our local chain kit builds on it.
- [koinos/koinos-contract-standards](https://github.com/koinos/koinos-contract-standards): the official KCS standards (KCS-4 tokens and others).
- [koilib](https://www.npmjs.com/package/koilib): the main JavaScript library for Koinos.
- [KoinDX token list](https://github.com/koindx/token-list): KoinDX's default token list; our verified token list builds on it and names it as a source.
- [docs.koinos.io/resources](https://docs.koinos.io/resources): the official list of community resources.
- [Koinos Nicknames](https://hive.blog/koinos/@jga/nicknames) by Julián González: the on-chain @name contract our name lookup will read.
- [Koinos governance](https://docs.koinos.io/overview/governance): how proposals and block producer votes work.

## Folder layout

| Folder | What goes there |
|---|---|
| `site/` | The website (GitHub Pages). `site/index.html` is the hub; each tool gets its own folder, like `site/allowances/`; `site/book/` is the picture book. |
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
npm run test:source-verification # source verification end to end, with a browser test (needs Docker)
npm run verify-source -- rebuild-all # rebuild every verified contract from its source (needs Docker)
npm run test:token-list # token list chain reader end to end, with a browser test (needs Docker)
npm run token-list:recheck # compare the token list with Koinos mainnet (read only)
npm run test:swap-quote # swap quotes end to end with real swaps, plus its page in a browser (needs Docker)
npm run test:twap-price # price feed standard: reference contract on a local chain, plus its page (needs Docker)
npm run upgrades:recheck # check watched contracts' code and permissions on mainnet (read only)
npm run test:upgrades # upgrade watcher end to end, plus its page in a browser (needs Docker)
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
