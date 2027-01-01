# Koinos Tools

Free, open tools and standards for the whole [Koinos](https://koinos.io) community.
MIT licensed: anyone may use, copy and build on everything here.

**Website:** https://koinos-tools.pages.dev/ (one hub page that links to every tool's page)

**New to crypto?** Read the picture book [Sam's Big Koinos Day](https://sams-koinos-book.pages.dev/):
one day of everyday life on a blockchain, with practice coins, quizzes and toys to play with
([story file](site/book/chapters.js)).

The first users are two community projects, [A Few Pools](https://afewpools.com) and Knode Games,
but every tool and standard here is meant for any wallet, dapp or node operator.

## Safety promises

- No Koinos Tools page asks for the private key or seed phrase of your own wallet. Three places hold a key on
  purpose, only in your browser, and say so on the page: the phone key wallet at pocket-signer.pages.dev (you make or open a key there,
  kept locked on your device), the picture book's practice guest wallet (a new key made for you: back it up, or move
  its coins to your own wallet) and gift links (a one-time key travels inside the link and can only claim that gift).
- Everything else that sends a transaction is signed in your own wallet (Kondor, or the phone key wallet), never by this code.
- Every test that sends a transaction runs on a private local test chain. No test signs or sends on mainnet.
- Every change has tests, and anything that builds transactions gets an independent review.

## Roadmap

**Every tool on one page:** https://koinos-tools.pages.dev/contents/ (made from the same list, so it is always current)

Built in this order, one pull request each. For each one we first check what the community
already has, and link to it or build on it rather than copy it.

| Order | # | Item | Group | Kind | Status |
|---|---|---|---|---|---|
| 0 | – | Repo setup: README, rules, tests, website hub | – | setup | done |
| 1 | 12 | Local test chain kit: one command starts a private Koinos test chain (Windows friendly) with test tokens. [Guide](https://koinos-tools.pages.dev/local-chain/), [code](tools/local-chain/) | Developer | tool | live |
| 2 | 11 | koilib fixes: a timeout on node calls and better mana estimates, then offered upstream. [Guide](https://koinos-tools.pages.dev/koilib-fixes/), [code](tools/koilib-fixes/) | Developer | tool | live |
| 3 | 3 | Allowance checker and revoke: see and cancel KCS-4 allowances a wallet has given, signing in your own wallet. [Page](https://koinos-tools.pages.dev/allowances/), [code](tools/allowances/) | Wallet | tool | live |
| 4 | 1 | Contract source verification: see whether a contract's code fingerprint matches its public source, rebuilt from scratch. [Page](https://koinos-tools.pages.dev/source-verification/), [code](tools/source-verification/), [standard](standards/source-verification/) | Developer | tool | live |
| 5 | 2 | Verified token list and look-alikes: the real addresses of Koinos tokens and known copies, as an open file and standard any wallet or dapp can read. [Page](https://koinos-tools.pages.dev/token-list/), [standard](standards/token-list/), [list file](site/token-list/mainnet.json), [code](tools/token-list/) | Wallet | standard | live |
| 6 | 14 | Open price feed standard (TWAP): how contracts read a fair, time-weighted price from DEX pools. [Page with demo](https://koinos-tools.pages.dev/twap-price/), [standard](standards/twap-price/), [code](tools/twap-price/) | Trading | standard | live |
| 7 | 13 | Shared swap and quote standard: routing across KoinDX, order books and other pools, with a demo. [Page](https://koinos-tools.pages.dev/swap-quote/), [standard](standards/swap-quote/), [code](tools/swap-quote/) | Trading | standard | live |
| 8 | 5 | Upgrade transparency: a standard for announcing contract upgrades, plus a page showing what is coming, what changed and who can change it. [Page](https://koinos-tools.pages.dev/upgrade-transparency/), [standard](standards/upgrade-transparency/), [code](tools/upgrade-transparency/) | Network | standard | live |
| 9 | 16 | Network health: nodes, block producers and the public node list: a free browser page with alerts, checked from your browser, plus the ranked node file apps read to fail over (roadmap item 24 is part of it). [Page](https://koinos-tools.pages.dev/health-board/), [code](tools/health-board/), [node list code](tools/rpc-nodes/), [node list](site/health-board/nodes.json), [ranked file](https://koinos-tools.pages.dev/rpc-nodes/data/rpc-nodes.json) | Network | tool | live |
| 10 | 18 | Research: faster back-to-back transactions: yes, up to 10 at once; findings, a design and a local chain test. [Page](https://koinos-tools.pages.dev/fast-tx-research/), [research note](docs/research/fast-back-to-back-transactions.md), [code](tools/fast-tx-research/) | Developer | research | live |
| 11 | 20 | Contract ABI registry: an open list of checked contract ABIs (the names and inputs of each contract's functions), plus the ABI a contract carries on chain. [Page](https://koinos-tools.pages.dev/abi-registry/), [code](tools/abi-registry/), [standard](standards/abi-registry/), [registry file](site/abi-registry/registry.json) | Developer | tool | live |
| 12 | 19 | Transaction explainer: read in plain words what a transaction will do before you sign it. [Page](https://koinos-tools.pages.dev/tx-explainer/), [code](tools/tx-explainer/) | Wallet | tool | live |
| 13 | 21 | Wallet safety scanner: risky allowances, unknown contracts and look-alike tokens for any address. [Page](https://koinos-tools.pages.dev/wallet-scanner/), [code](tools/wallet-scanner/) | Wallet | tool | live |
| 14 | 22 | Mana calculator: how much Mana you have, what actions really cost (measured from mainnet blocks), and when it refills. [Page](https://koinos-tools.pages.dev/mana-calculator/), [code](tools/mana-calculator/) | Wallet | tool | live |
| 15 | 23 | Governance tracker: every open governance proposal, what it would change, its stage, votes and dates. [Page](https://koinos-tools.pages.dev/governance/), [code](tools/governance/) | Network | tool | live |
| 16 | 25 | Token holders and supply: supply, top holders and spread for any KCS-4 token, read from the chain. [Page](https://koinos-tools.pages.dev/token-holders/), [code](tools/token-holders/) | Network | tool | live |
| 17 | 26 | Event alert recipes: removed from the site on 2026-12-16 at Carl's request (the email alerts ran on a timer in the person's own GitHub account, which GitHub does not allow; the number stays). The command line is still in [tools/event-recipes](tools/event-recipes/). | Developer | tool | removed |
| 18 | 27 | Name lookup and nicknames: look up @names with look-alike warnings, and create your own @name (Koinos Nicknames contract). [Page](https://koinos-tools.pages.dev/names/), [code](tools/names/) | Wallet | tool | live |
| 19 | 28 | Wallet history in plain words: what happened to any wallet, newest first, in sentences, with links to explorers and a spreadsheet download. [Page](https://koinos-tools.pages.dev/wallet-history/), [code](tools/wallet-history/) | Wallet | tool | live |
| 20 | 29 | Portfolio: everything one or more wallets hold, valued in KOIN from the pools (and in US dollars when there is a sure price), with what selling would really pay. [Page](https://koinos-tools.pages.dev/portfolio/), [code](tools/portfolio/) | Wallet | tool | live |
| 21 | 30 | Address book and address safety check: your own labels kept in your browser, and a check of any address or @name before you send (look-alikes, copies, contracts). [Page](https://koinos-tools.pages.dev/address-book/), [code](tools/address-book/) | Wallet | tool | live |
| 22 | 31 | Airdrop tool: send a token to many wallets from a list or a token's holders; the token must pass our contract checks, and you sign in your own wallet. [Page](https://koinos-tools.pages.dev/airdrop/), [code](tools/airdrop/) | Network | tool | live |
| 23 | 32 | Token launch templates: start a real token from a checked template, with an optional buy and sell tax (at most 10%, can only go down), fixed supply and a code lock, tried on the local test chain first (not a launchpad). [Page](https://koinos-tools.pages.dev/token-launch/), [code](tools/token-launch/) | Make your own | tool | live |
| 24 | 33 | Preview before signing, for apps: one line an app adds so users see what a transaction does, in plain words, before their wallet signs it, with Continue and Cancel. [Page](https://koinos-tools.pages.dev/sign-preview/), [code](tools/sign-preview/) | Developer | tool | live |
| 25 | 34 | Chain memory: every contract ever uploaded, its code family, tokens and upgrade history, as open files; look up any address, see its past and others with the same code or name. [Page](https://koinos-tools.pages.dev/chain-memory/), [code and data](tools/chain-memory/) | Developer | tool | live |
| 26 | 35 | Burn and block reward calculator: what burning KOIN and producing blocks (yourself or in a pool) earns, from live chain numbers checked against real blocks. [Page](https://koinos-tools.pages.dev/burn-rewards/), [code](tools/burn-rewards/) | Network | tool | live |
| 27 | 36 | Contract diff: compare two versions of a contract (or two contracts): code, upgrade rights, size and functions added or removed, from its upload history. [Page](https://koinos-tools.pages.dev/contract-diff/), [code](tools/contract-diff/) | Developer | tool | live |
| 28 | 37 | Token lock: vesting, staking rewards and liquidity lock: lock tokens until a date or release them bit by bit, pay staking rewards, or lock pool shares so liquidity cannot be pulled. [Page](https://koinos-tools.pages.dev/token-lock/), [code](tools/token-lock/) | Make your own | tool | live |
| 29 | 38 | 2-of-3 multisig wallet: a shared wallet where any 2 of 3 keys must agree before tokens move. [Page](https://koinos-tools.pages.dev/multisig/), [code](tools/multisig/) | Make your own | tool | live |
| 30 | 39 | Escrow for OTC and P2P deals: both sides deposit, the swap happens only when both are in, and everyone can take their tokens back after a deadline. [Page](https://koinos-tools.pages.dev/escrow/), [code](tools/escrow/) | Make your own | tool | live |
| 31 | 40 | DAO voting: proposals token holders vote on with locked tokens, a start, an end and a minimum turnout; built from the A Few Pools votes contract. [Page](https://koinos-tools.pages.dev/dao-voting/), [code](tools/dao-voting/) | Make your own | tool | live |
| 32 | 41 | Fair sale with a bonding curve: removed from the site on 2026-12-06 at Carl's request (the number stays so later items keep theirs). | Make your own | tool | removed |
| 33 | 42 | Raffle and giveaway with provably fair winners: winners picked from future Koinos blocks, checkable by anyone; based on the WinFairly draw method. [Page](https://koinos-tools.pages.dev/raffle/), [code](tools/raffle/) | Make your own | tool | live |
| 34 | 43 | Airdrop claims: the sender locks tokens and a list in one shared, code-locked claims contract; anyone types an address to find every airdrop waiting for it and claims it. Each airdrop ends never or on a date, after which unclaimed tokens are locked forever or burned. [Page](https://koinos-tools.pages.dev/airdrop-claims/), [code](tools/airdrop-claims/) | Network | tool | live |
| 35 | 44 | Cross-chain swaps: trade Koinos tokens for coins on other chains (Ethereum, BNB Chain and more) with hash-time-locked deposits on both sides, so both get paid or both get their coins back; test networks first. [Page](https://koinos-tools.pages.dev/cross-chain-swap/), [code](tools/cross-chain-swap/) | Trading | tool | live |
| 36 | 45 | Community polls: one wallet, one thumbs up or down, free except Mana and no tokens locked; only the poll owner adds questions, each with a rule fixed before its first vote; later, advisory votes weighted by one token that anyone can recount. A free poll, not a binding token vote. Built from the A Few Pools Roadmap votes contract. [Page](https://koinos-tools.pages.dev/community-polls/), [code](tools/community-polls/) | Make your own | tool | live |
| 37 | 46 | KoinCity stakes viewer: paste any address to see its KoinCity stakes, rewards and locks (read only), with reward tokens not on the verified list flagged. [Page](https://koinos-tools.pages.dev/koincity-stakes/), [code](tools/koincity-stakes/) | Wallet | tool | live |
| 38 | 47 | Liquidity positions (Portfolio add-on): A Few Pools and KoinDX pool shares for any address, with "your share now vs if you had just held" (read only). [Page](https://koinos-tools.pages.dev/liquidity-positions/), [code](tools/liquidity-positions/) | Wallet | tool | live |
| 39 | 48 | Known contracts list: name, address and code fingerprint of the A Few Pools pool, Baskets and votes contracts (more later), as an open file the wallet scanner, upgrade transparency and the ABI registry use to label them. [Page](https://koinos-tools.pages.dev/known-contracts/), [standard](standards/known-contracts/), [code](tools/known-contracts/) | Developer | standard | live |
| 40 | 49 | KOIN price in US dollars: a median across the deepest KOIN/stablecoin pools on A Few Pools and KoinDX, weighted by liquidity, skipping thin or drained pools, showing which pools fed it (read only). [Page](https://koinos-tools.pages.dev/koin-usd-price/), [code](tools/koin-usd-price/) | Trading | tool | live |
| 41 | 50 | Swap links and swap box: make an afewpools.com swap link with the tokens and amount filled in, or copy the A Few Pools embed snippet for your own site (links only, no code copied). [Page](https://koinos-tools.pages.dev/swap-links/), [code](tools/swap-links/) | Trading | tool | live |
| 42 | 51 | Pool depth board: reserves of every KOIN pool on A Few Pools and KoinDX, with a warning when a pool drops sharply, like the KOIN/vUSDT drain on 2-3 Dec 2026 (read only). [Page](https://koinos-tools.pages.dev/pool-depth/), [code](tools/pool-depth/) | Trading | tool | live |
| 43 | 52 | Token report card: paste any token for one grade (A to F) with plain reasons, made only from checks the hub already has (verified source, token list and look-alikes, owner and upgrade powers, taxes, holder spread, locks, pool depth on A Few Pools first, then KoinDX), plus a Swap on A Few Pools button (read only). [Page](https://koinos-tools.pages.dev/token-report-card/), [code](tools/token-report-card/) | Trading | tool | live |
| 44 | 53 | Pay me links: make a "Pay 50 KOIN to @name" link or QR code with a note; the payer checks a preview and pays in their own wallet, and the page shows paid or not paid from the chain. Uses the address book and @nicknames. No server. [Page](https://koinos-tools.pages.dev/pay-links/), [code](tools/pay-links/) | Wallet | tool | live |
| 45 | 54 | Gift links: send KOIN or a token straight to a friend's wallet (address or @name) with a short note; it arrives in the next block, nothing to claim, and their history shows the note. Friend has no wallet yet? Send a gift link they claim later (take it back until then). Part of the Pay me links family. [Page](https://koinos-tools.pages.dev/gift-links/), [code](tools/gift-links/) | Wallet | tool | live |
| 46 | 55 | Split the bill: a total, a note and who is in give one bill link; each person taps their name and pays their share in their own wallet (as a Pay me link), and the page shows who has paid from the chain. No server. [Page](https://koinos-tools.pages.dev/split-bill/), [code](tools/split-bill/) | Wallet | tool | live |
| 47 | 56 | Tip jar: one line to paste onto any website (or a Markdown line for a README) shows a tip button; a visitor picks an amount, checks a preview and tips in their own wallet (as a Pay me link). A plain link, no script on your site, no server. [Page](https://koinos-tools.pages.dev/tip-jar/), [code](tools/tip-jar/) | Wallet | tool | live |
| 48 | 57 | Prove I own this wallet: sign a short message in your own wallet (nothing sent, no Mana) and share the proof as a link; anyone can check it on a verify page. [Page](https://koinos-tools.pages.dev/wallet-proof/), [code](tools/wallet-proof/) | Wallet | tool | live |
| 49 | 58 | Names for every code family: each of the 329 different contract codes on Koinos has a plain name (KoinDX pool share, token template, smart account...) with how sure we are: named from its source, likely from its functions, or not yet. Chain memory and the contract finder show it for every contract. Names come from the contract audit. Upgrade to Chain memory. (Idea 1.) [Page](https://koinos-tools.pages.dev/chain-memory/), [code](tools/chain-memory/src/summary.js) | Developer | upgrade | live |
| 50 | 59 | Every contract's functions saved: every function each contract's code answers is saved (from the contract audit, which read the code of every family), with the ABI each was uploaded with. Chain memory lists them, offers the ABI to download, and the contract finder searches by function name, like get_pool. Upgrade to Chain memory. (Idea 2.) [Page](https://koinos-tools.pages.dev/chain-memory/), [code](tools/contract-finder/src/find.js) | Developer | upgrade | live |
| 51 | 60 | Chain memory keeps itself fresh: a refresh reads the newest irreversible blocks (read only, on the owner's computer before each site update, never on a GitHub timer) and adds new uploads and upgrades to Chain memory. Upgrade to Chain memory. (Idea 3.) [Page](https://koinos-tools.pages.dev/chain-memory/), [code](tools/chain-memory/src/refresh.js) | Developer | upgrade | live |
| 52 | 61 | Contract finder: type a token symbol, a name, a project or an address and see every matching contract on Koinos, as you type, with verified ones marked and look-alikes (same symbol) flagged. Searches Chain memory. Not a block explorer: no blocks or transactions, just "which contract is this". (Idea 4.) [Page](https://koinos-tools.pages.dev/contract-finder/), [code](tools/contract-finder/) | Developer | tool | live |
| 53 | 62 | Who made this token?: The token report card shows when a token was put on chain, the wallet that paid for it, and every other contract that wallet made, each one a click from its own grade, to spot copy-paste scams and repeat rug pulls. Upgrade to Token report card. (Idea 5.) [Page](https://koinos-tools.pages.dev/token-report-card/), [code](tools/chain-memory/src/summary.js) | Trading | upgrade | live |
| 54 | 63 | Look-alikes from the whole chain: Every token on chain that shares a name (4 BTC, 4 ETH, 2 USDT, 7 TEST...) or borrows a famous coin's name is listed on the token list page and flagged by every page that checks a token: the wallet scanner, report card, portfolio, history and airdrop check. Refreshed with each site update. Upgrade to Verified token list and look-alikes. (Idea 6.) [Page](https://koinos-tools.pages.dev/token-list/), [code](tools/token-list/src/same-names.js) | Wallet | upgrade | live |
| 55 | 64 | Every token, graded: the token report card run on all 309 tokens, published as one list to sort and filter: safe, risky or dead at a glance, with a Swap on A Few Pools button where a pool exists. (Idea 7.) [Page](https://koinos-tools.pages.dev/token-grades/), [code](tools/token-grades/) | Trading | tool | live |
| 56 | 65 | New on Koinos: a list of the newest contracts and tokens with plain labels and grades, plus an RSS feed, so people see new projects (and new scams) early. (Idea 9.) [Page](https://koinos-tools.pages.dev/new-on-koinos/), [code](tools/new-on-koinos/) | Network | tool | live |
| 57 | 66 | Koinos facts for AI helpers: a machine-readable pack of Koinos facts (system contracts, gotchas, code families, ABIs) so Claude and other AI helpers answer Koinos questions correctly. Upgrade to Chain memory. (Idea 10.) Download it, or copy one line into your AI helper, on the chain memory page; remade with each site update. [Page](https://koinos-tools.pages.dev/chain-memory/#ai-helpers), [code](tools/chain-memory/src/ai-facts.js) | Developer | upgrade | live |
| 58 | 67 | Dead or alive?: the token report card shows when a token or contract was last used and whether holders are still there, so people avoid abandoned projects. Upgrade to Token report card. (Idea 12.) [Page](https://koinos-tools.pages.dev/token-report-card/), [code](tools/token-report-card/src/activity.js) | Trading | upgrade | live |
| 59 | 68 | Contract safety check: for any contract, not only tokens: can someone mint, pause, block wallets or upgrade it, and who. Read before you approve or deposit (read only). (Idea 13.) [Page](https://koinos-tools.pages.dev/contract-safety/), [code](tools/contract-safety/) | Wallet | tool | live |
| 60 | 69 | Address poisoning alarm: the address check flags wallets in your history that look like your real contacts (same first and last letters), a common trick that empties wallets. Upgrade to Address book and address safety check. (Idea 14.) "Scan my history" on the address check page; the fake and real address side by side, the different middle marked. [Page](https://koinos-tools.pages.dev/address-book/#poisoning), [code](tools/address-book/src/poisoning.js) | Wallet | upgrade | live |
| 61 | 70 | Official links: one checked list of each Koinos project's real websites and contracts, as an open file other tools use, plus paste any link to see if it is real or a look-alike. Fake sites are the top way people lose coins. (Idea 15.) [Page](https://koinos-tools.pages.dev/official-links/), [code](tools/official-links/) | Network | tool | live |
| 62 | 71 | Report a scam: a simple GitHub form to report a scam token, contract or site. Checked reports show as red warnings in the wallet scanner and the address check. (Idea 16.) [Page](https://koinos-tools.pages.dev/report-scam/), [code](tools/report-scam/) | Wallet | tool | live |
| 63 | 72 | Revoke many at once: the allowance checker cancels several approvals in one transaction, signed once in your own wallet: tick every unlimited one in one click, and more than 10 are sent 10 at a time. Upgrade to Allowance checker and revoke. (Idea 20.) [Page](https://koinos-tools.pages.dev/allowances/), [code](tools/allowances/src/allowances.js) | Wallet | upgrade | live |
| 64 | 73 | Wallet trust check: before a person-to-person deal: the wallet's age, activity, scam reports and @name, in the address check. Escrow itself stays on A Few Pools. Upgrade to Address book and address safety check. (Idea 21.) [Page](https://koinos-tools.pages.dev/address-book/), [code](tools/address-book/src/trust.js) | Wallet | upgrade | live |
| 65 | 74 | Same code as a known scam: the wallet scanner warns when a contract runs the same code as one already reported as a scam. Needs Report a scam first. Upgrade to Wallet safety scanner. [Page](https://koinos-tools.pages.dev/wallet-scanner/), [code](tools/report-scam/src/report-scam.js) | Wallet | upgrade | live |
| 66 | 75 | Approval alerts: removed from the site on 2026-12-16 with the event alert recipes it upgraded (the number stays). | Developer | upgrade | removed |
| 67 | 76 | Pre-deploy checklist: checks a contract before upload for the Koinos traps we found (1 KB system buffer, authority checks, allowances that survive sealing), with plain fixes. (Idea 27.) [Page](https://koinos-tools.pages.dev/predeploy-check/), [code](tools/predeploy-check/) | Developer | tool | live |
| 68 | 77 | Shop checkout screen: a tablet page for a shop: type the price, show a QR code, it turns green when paid, with a daily total. Built on Pay me links; no server. (Idea 28.) | Wallet | tool | removed |
| 69 | 78 | Receipts: pay me links make a printable receipt for any payment, with the note and a link anyone can use to check it on chain. Upgrade to Pay me links. (Idea 29.) [Page](https://koinos-tools.pages.dev/pay-links/), [code](tools/pay-links) | Wallet | upgrade | live |
| 70 | 79 | Yearly tax report: every buy, sell, swap, reward and payment of a Koinos wallet for one year, with the KOIN value of each swap, as a spreadsheet to give an accountant or import into a tax app like Koinly (read only). Koinos only: other chains are left to tax apps that already cover them. [Page](https://koinos-tools.pages.dev/tax-report/), [code](tools/tax-report/) | Wallet | tool | live |
| 71 | 80 | My Koinos card: a one-page profile to share: @name, address, QR code, links and a tip button, instead of a long address. (Idea 33.) [Page](https://koinos-tools.pages.dev/koinos-card/), [code](tools/koinos-card/) | Wallet | tool | live |
| 72 | 81 | Clean up tiny balances: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: Shows the small leftover tokens in a wallet and opens A Few Pools swaps to turn them into KOIN (links to A Few Pools, no swap code of our own). | Wallet | tool | removed |
| 73 | 82 | Scan a QR with the camera: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: Pay me links open from the phone camera, so paying in person takes seconds. Upgrade to Pay me links. | Wallet | upgrade | removed |
| 74 | 83 | Price alerts: a new alert recipe: an email when KOIN or a token crosses a price you pick. Only built with an honest price nobody has to run a server for: the price read straight from the pool on chain, by the person's own free GitHub Action (no price API of ours). Upgrade to Event alert recipes. | Developer | upgrade | removed |
| 75 | 84 | Daily wallet summary: a new alert recipe: a daily email of what came in, what went out and any new approvals. Upgrade to Event alert recipes. (Idea 41.) | Developer | upgrade | removed |
| 76 | 85 | Which wallet should I use?: kondor, Koin Vault and other Koinos wallets compared in plain words: what each does, phone or computer, and how to stay safe. (Idea 45.) [Page](https://koinos-tools.pages.dev/which-wallet/), [code](tools/which-wallet/) | Wallet | guide | live |
| 77 | 86 | Token profile page: a project's page: logo, links, verified contract, holders and A Few Pools pools. Anyone can create the page for their own token; the owner proves it with a signed message (Prove I own this wallet). [Page](https://koinos-tools.pages.dev/token-profile/), [code](tools/token-profile/) | Network | tool | live |
| 78 | 87 | Token logos: the token list gets logos, added by each token's owner with a signed message, so wallets and apps show logos instead of blank circles. Upgrade to Verified token list and look-alikes. (Idea 47.) [Page](https://koinos-tools.pages.dev/token-list/), [code](tools/token-list/src/logos.js) | Wallet | upgrade | live |
| 79 | 88 | Holder snapshot at a block: token holders shows who held a token at any past block (read only, run by hand on a node for big tokens), for fair airdrops and votes. Upgrade to Token holders and supply. (Idea 48.) [Page](https://koinos-tools.pages.dev/token-holders/), [code](tools/token-holders/src/snapshot.js) | Network | upgrade | live |
| 80 | 89 | NFT viewer: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: See the NFTs any wallet holds, with pictures and collection names, read from the chain. | Wallet | tool | removed |
| 81 | 90 | Treasury view: a project's wallets, token locks and multisig in one plain page, so holders can see the project's money is safe (read only). (Idea 63.) | Network | tool | removed |
| 82 | 91 | Price history for any token: a price chart for any token from past swaps on A Few Pools and KoinDX, with a Swap on A Few Pools button. Kept light: where KoinFlow already has live charts (like koinflow.netlify.app/trade/UP-KOIN), link there instead of building our own. | Trading | tool | removed |
| 83 | 92 | Every pool, not only KOIN pools: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: The pool depth board covers every A Few Pools pair and all 664 KoinDX pairs, not only KOIN pools. Upgrade to Pool depth board. | Trading | upgrade | removed |
| 84 | 93 | Top tokens this week: a ticker board of every token with a KOIN pool on A Few Pools or KoinDX: price in KOIN (and in dollars when there is a sure price), KOIN in its pools, this week's change and biggest movers, every column sortable, with an A Few Pools button and a KoinFlow chart link (no charts of our own). [Page](https://koinos-tools.pages.dev/top-tokens/), [code](tools/top-tokens/) | Trading | tool | live |
| 85 | 94 | Price impact warning: the swap quote snippet warns "this swap moves the price 12%" before signing, so apps stop painful mistakes on thin pools. Upgrade to Shared swap and quote standard. (Idea 68.) [Page](https://koinos-tools.pages.dev/swap-quote/), [code](tools/swap-quote/src/format.js) | Trading | upgrade | live |
| 86 | 95 | Old KoinDX pool shares finder: liquidity positions finds forgotten shares in all 664 KoinDX pairs and shows how to take them out. Upgrade to Liquidity positions. (Idea 71.) | Wallet | upgrade | removed |
| 87 | 96 | Token price embed: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: One line to paste onto any website shows a token's live price, linking to A Few Pools. | Trading | tool | removed |
| 88 | 97 | Burn pool comparison: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: Compare the public Koinos burn pools: share of rewards, fees, payouts and history, from the chain (read only). | Network | tool | removed |
| 89 | 98 | Producer report cards: the network health page gets a report card per block producer and burn pool (Fogata pools named): blocks made, how many its VHP suggests, and how often it made blocks over two weeks of checks. Upgrade to Network health: nodes, block producers and the public node list. [Page](https://koinos-tools.pages.dev/health-board/), [code](tools/health-board/) | Network | upgrade | live |
| 90 | 99 | KOIN supply over time: KOIN, VHP, the burned share and new KOIN each month, from the chain, with proof. (Idea 75.) | Network | tool | removed |
| 91 | 100 | Governance alerts: a new alert recipe: an email when a governance proposal appears or a vote ends. Upgrade to Event alert recipes. (Idea 77.) | Developer | upgrade | removed |
| 92 | 101 | Starter app: a small, tested app: connect Kondor, read, send with the sign preview. A new builder has a working app in minutes. (Idea 81.) [Page](https://koinos-tools.pages.dev/starter-app/), [code](tools/starter-app/) | Developer | tool | live |
| 93 | 102 | Code cookbook: about 40 tiny copy-paste recipes (read a balance, send, approve, read events), each tested on the local chain. (Idea 82.) [Page](https://koinos-tools.pages.dev/code-cookbook/), [code](tools/code-cookbook/) | Developer | guide | live |
| 94 | 103 | Event decoder: decodes any contract's events with ABIs built into the site (never ABIs from the chain in the browser), for apps and alerts. (Idea 84.) [Page](https://koinos-tools.pages.dev/event-decoder/), [code](tools/event-decoder/) | Developer | tool | live |
| 95 | 104 | Mana cost report for a contract: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: Runs each function of a contract on the local test chain and lists its Mana cost, so builders know what their app costs to use. | Developer | tool | removed |
| 96 | 105 | Batch reads for apps: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: The koilib fixes get one helper that reads many balances and contracts in few calls: faster pages, less load on public nodes. Upgrade to koilib fixes. | Developer | upgrade | removed |
| 97 | 106 | Plain-word glossary: every Koinos word a beginner meets (Mana, VHP, burn, authority...), one sentence each with a picture. (Idea 93.) [Page](https://koinos-tools.pages.dev/glossary/), [code](tools/glossary/) | Wallet | guide | live |
| 98 | 107 | Get KOIN safely: where to get KOIN, how to move it into a Koinos wallet, and the traps to avoid, in numbered steps. (Idea 99.) [Page](https://koinos-tools.pages.dev/get-koin/), [code](tools/get-koin/) | Wallet | guide | live |
| 99 | 108 | This week on Koinos: the last 7 days of Koinos in one page: transactions and active wallets, new and upgraded contracts, the busiest contracts, Koinos Fund proposals and their next payout, and the busiest KoinDX pairs. Refreshed with each site update, read only. [Page](https://koinos-tools.pages.dev/this-week/), [code](tools/this-week/) | Network | tool | live |
| 100 | 109 | Connect button kit: a drop-in connect button for apps: spots a missing Kondor, stops waiting after a few seconds and says what to do. [Page](https://koinos-tools.pages.dev/connect-button-kit/), [code](tools/connect-button-kit/) | Developer | tool | live |
| 101 | 110 | Mana budget helper: one function an app calls to tell a player how many actions their Mana allows now and when it refills. [Page](https://koinos-tools.pages.dev/mana-budget/), [code](tools/mana-budget/) | Developer | tool | live |
| 102 | 111 | Fair game helpers: a small library for commit-and-reveal moves and fair random picks from a future block, so games cannot be rigged. [Page](https://koinos-tools.pages.dev/fair-game-helpers/), [code](tools/fair-game-helpers/) | Developer | tool | live |
| 103 | 112 | Game kit: reviewed contracts for daily check-ins, streaks, badges and leaderboards that every game here reuses, tested on a local chain. [Page](https://koinos-tools.pages.dev/game-kit/), [code](tools/game-kit/) | Developer | tool | live |
| 104 | 113 | Why won't it send?: one page that checks the usual reasons a send fails: Kondor missing or locked, wrong network, KOIN held back by used Mana, not enough Mana. [Page](https://koinos-tools.pages.dev/why-wont-it-send/), [code](tools/why-wont-it-send/) | Wallet | tool | live |
| 105 | 114 | I think I got hacked: a calm numbered plan: cancel spending rights, move what is left to a new wallet, check who controls the account. [Page](https://koinos-tools.pages.dev/got-hacked/), [code](tools/got-hacked/) | Wallet | tool | live |
| 106 | 115 | Share cards: any result on the site (a grade, a score, a streak) becomes a shareable picture and link. | Wallet | tool | removed |
| 107 | 116 | Koinos morning page: one page each morning: yesterday on the chain, new contracts, today's game and one safety tip. | Network | tool | removed |
| 108 | 117 | Weekly challenge: one shared goal each week, like 500 wallets saying gm, with a live progress bar read from the chain. [Page](https://koinos-tools.pages.dev/weekly-challenge/), [code](tools/weekly-challenge/) | Play | tool | live |
| 109 | 118 | Koinos Wrapped: dropped on 2026-12-09 at Carl's request before it was started (the number stays so later items keep theirs). It was: A year-in-review card for any wallet: actions, tokens, streaks and badges, ready to share. | Wallet | tool | removed |
| 110 | 119 | Spot the fake: ten quick rounds: two tokens or addresses side by side, pick the real one. Uses real look-alikes from the token list. [Page](https://koinos-tools.pages.dev/spot-the-fake/), [code](tools/spot-the-fake/) | Play | tool | live |
| 111 | 120 | Koinos trivia daily: five quick questions about Koinos each day. Free in the browser, each answer with why and where the fact comes from. [Page](https://koinos-tools.pages.dev/trivia-daily/), [code](tools/trivia-daily/) | Play | tool | live |
| 112 | 121 | Koin clicker daily: tap a big KOIN coin for 30 seconds in the browser. Every tap uses Mana that refills, so a steady rhythm wins. Today's best stays on this device. [Page](https://koinos-tools.pages.dev/koin-clicker/), [code](tools/koin-clicker/) | Play | tool | live |
| 113 | 122 | Streak garden: water your plant once a day; it grows with your streak, and one free rain day a week covers a missed day. [Page](https://koinos-tools.pages.dev/streak-garden/), [code](tools/streak-garden/) | Play | tool | live |
| 114 | 123 | Boss raid: a giant community monster with a million health points. Each wallet hits it once a day, the damage comes from the block, and the last hitter gets a badge. [Page](https://koinos-tools.pages.dev/boss-raid/), [code](tools/boss-raid/) | Play | tool | live |
| 115 | 124 | Word of the block: a daily five-letter word whose answer is locked on chain the day before. Guesses are free; posting your result keeps your streak. [Page](https://koinos-tools.pages.dev/word-of-the-block/), [code](tools/word-of-the-block/) | Play | tool | live |
| 116 | 125 | Chain scavenger hunt: ten clues lead to real things on Koinos, like an @name, a contract or a block. Solve all ten for the week's badge. [Page](https://koinos-tools.pages.dev/scavenger-hunt/), [code](tools/scavenger-hunt/) | Play | tool | live |
| 117 | 126 | Pocket Signer: an extra way in for phone users, next to wallets like Koin Vault and Kondor: open your own key or backup file on a page of its own, sign with a check before every signature, then disconnect. Nothing is kept on any server. | Wallet | tool | building |
| 118 | 127 | Guided tour: an optional step-by-step tour for newcomers: what Koinos Tools can do, how to pick and make a wallet, connect it, stay safe, pay, trade, play and learn. Nothing forced: skip any step, try each thing in a new tab. [Page](https://koinos-tools.pages.dev/site-tour/), [code](tools/site-tour/) | Wallet | guide | live |
| 119 | 128 | Easter egg hunt: eggs hidden around the site hold real tokens that the owner can top up at any time. Find one, claim it once with your own wallet, and the reward can shrink with every find. [Page](https://koinos-tools.pages.dev/egg-hunt/), [code](tools/egg-hunt/) | Play | tool | live |
| 120 | 129 | Install the hub as an app: koinos Tools can be added to a phone's home screen and opens like an app, so daily pages are one tap away. (Next-100 idea 94.) [Page](https://koinos-tools.pages.dev/installable-app/), [code](tools/installable-app/) | Wallet | tool | live |
| 121 | 130 | Mana sponsor for any app: a Mana Station: a contract that pays the Mana for the wallets on its list, up to a daily amount each, so people and apps with no KOIN can still send. Free senders and gifts from the owner, plans of 1, 7 or 30 days paid in vUSDT or vUSDC (straight to the owner), and big-upload tickets. (Next-100 idea 32.) [Page](https://koinos-tools.pages.dev/mana-sponsor/), [code](tools/mana-sponsor/) | Wallet | tool | live |
| 122 | 131 | Fairer report cards: report card grades got a second look so they feel fair (a check this site cannot make no longer costs points), and every card lists the fair steps a project can take to raise its grade, like verifying its source, locking liquidity or using a multisig. No one can pay for a better grade. Upgrade to Token report card. [Page](https://koinos-tools.pages.dev/token-report-card/), [code](tools/token-report-card/) | Trading | upgrade | live |
| 123 | 132 | Token compare: two or three tokens side by side: grade, holders, pools, powers and age, with an A Few Pools button for each. | Trading | tool | removed |
| 124 | 133 | Unlock calendar: a calendar of when locked tokens, vesting and locked pool shares unlock, read from the token lock contracts. | Network | tool | removed |
| 125 | 134 | Network health light: a small green, yellow or red light in every page's footer shows if the network is healthy now, linking to the health board. Upgrade to Network health: nodes, block producers and the public node list. | Network | upgrade | removed |
| 126 | 135 | Journeys: short guided paths across tools with "Step 2 of 5": stay safe, check a token, get paid, run a community, build an app. Upgrade to Guided tour. [Page](https://koinos-tools.pages.dev/site-tour/), [code](tools/site-tour/src/journeys.js) | Wallet | upgrade | live |
| 127 | 136 | Backup wallet: a contract template: if the owner does nothing for a time they choose, a backup wallet they named can take over, for inheritance and lost keys. (Next-100 idea 18.) | Make your own | tool | removed |
| 128 | 137 | Big holder moves: shows when the biggest holders of a token move or sell, with a command to check it yourself. (Next-100 idea 25.) [Page](https://koinos-tools.pages.dev/big-holder-moves/), [code](tools/big-holder-moves/) | Network | tool | live |
| 129 | 138 | Recurring payments: set up a payment that repeats, like a subscription or allowance, that the payer can stop at any time. (Next-100 idea 31.) | Wallet | tool | removed |
| 130 | 139 | Other languages: the site in other languages, starting with the most used tools and the safety words. (Next-100 idea 95.) | Wallet | tool | removed |
| 131 | 140 | Producer setup checker: paste a producer address: is the producer key registered with the block production contract, is there enough VHP, and when was the last block made (read only). | Network | tool | removed |
| 132 | 141 | Spam token filter: hides junk tokens that were airdropped to a wallet from the portfolio and wallet history, with a "show hidden" switch. Upgrade to Portfolio. [Page](https://koinos-tools.pages.dev/portfolio/), [code](tools/portfolio/src/spam.js) | Wallet | upgrade | live |
| 133 | 142 | Liquidity lock expiry alerts: a new alert recipe that warns holders before a pool's locked shares unlock, the usual moment a project pulls its liquidity. Upgrade to Event alert recipes. | Developer | upgrade | removed |
| 134 | 143 | Project incident banner: when a project is hacked or paused, a warning shows on every tool that touches its contracts, from one checked list. | Wallet | tool | removed |
| 135 | 144 | Bug bounty board: projects post rewards for finding bugs in their contracts. The board checks live that the reward money is really there, and lists every payout with its transaction. [Page](https://koinos-tools.pages.dev/bug-bounty/), [code](tools/bug-bounty/) | Network | tool | live |
| 136 | 145 | Koinos job board: people post tasks and gigs paid in KOIN, with escrow for the payment. | Network | tool | removed |
| 137 | 146 | Merchant directory: a list of shops and sites that take KOIN, each with a checked pay link or tip jar. Shops add themselves with a signed message. | Wallet | tool | removed |
| 138 | 147 | Public testnet faucet: gives test KOIN on the public testnet, so builders can test there, not only on their own computer. Check first whether the community already runs one. | Developer | tool | removed |
| 139 | 148 | Contract playground: a simple form for any contract with a checked ABI on this site (the ABI registry, never one from the chain in the browser), to call its read functions without writing code. [Page](https://koinos-tools.pages.dev/contract-playground/), [code](tools/contract-playground/) | Developer | tool | live |
| 140 | 149 | Invoice tracker: for freelancers and small shops: make an invoice or receipt to print or send, with or without crypto (a Pay me link is optional), and keep a list of the ones you sent, with due dates and paid or unpaid read from the chain. [Page](https://koinos-tools.pages.dev/invoice-tracker/), [code](tools/invoice-tracker/) | Wallet | tool | live |
| 141 | 150 | Our own web address: the site moves to Carl's own domain on Cloudflare Pages (free, business use allowed), with free privacy-friendly visitor counts. GitHub keeps building and testing; the old address forwards, and the sign preview add-on stays where apps load it. | Developer | tool | removed |
| 142 | 151 | Sponsor spots: a "Featured project" spot on Home and on token pages, always labelled Sponsored. A project books weeks with a Pay me link; a check run by hand sees the payment on chain and shows the banner for the weeks paid. Paid up front, so every spot earns; no ad networks. Paying never changes a grade, warning or verified mark. Empty weeks show A Few Pools and Knode Games. [Page](https://koinos-tools.pages.dev/sponsor-spots/), [code](tools/sponsor-spots/) | Network | tool | live |
| 143 | 152 | Supporters wall: anyone who tips Koinos Tools gets their @name or address on a supporters wall for a month, read from the chain. No sign-up. Upgrade to Tip jar. [Page](https://koinos-tools.pages.dev/tip-jar/), [code](tools/tip-jar/src/supporters.js) | Wallet | upgrade | live |
| 144 | 153 | A Few Pools links everywhere, counted: every swap, pool and trade button on the site goes to A Few Pools with the Koinos Tools tag (ref=tools), checked by a test, so A Few Pools can count each month what Koinos Tools brings. Upgrade to Swap links and swap box. [Page](https://koinos-tools.pages.dev/swap-links/), [code](site/assets/ref-links.js) | Trading | upgrade | live |
| 145 | 154 | Partner links: a short page of outside services that really help, like Koinly for taxes on other chains, each clearly marked as a partner link that may pay Koinos Tools. Tools link here only where it helps the person. [Page](https://koinos-tools.pages.dev/partner-links/), [code](tools/partner-links/) | Wallet | tool | live |
| 146 | 155 | This week, posted for you: a command Carl runs on his computer (never a GitHub Action) posts "This week on Koinos" to a Koinos Tools Telegram channel and Discord server, with a link back. Carl sets the channel keys once; nobody else sees them. Upgrade to This week on Koinos. [Page](https://koinos-tools.pages.dev/this-week/), [code](tools/this-week/src/auto-post.js) | Network | upgrade | live |
| 147 | 156 | Found in search, nice when shared: a sitemap, a clear title and description for every page, preview pictures when a link is shared, and RSS feeds for New on Koinos and This week, all made by the build. [Page](https://koinos-tools.pages.dev/search-previews/), [code](tools/search-previews/) | Developer | tool | live |
| 148 | 157 | Giveaway picker, no wallet needed: the raffle gets an everyday mode for streamers, teachers and clubs: paste a list of names, pick winners from a future Koinos block, and share a link anyone can check. No wallet, no crypto needed. Upgrade to Raffle and giveaway with provably fair winners. [Page](https://koinos-tools.pages.dev/raffle/), [code](tools/raffle/src/share.js) | Make your own | upgrade | live |
| 149 | 158 | Secret Santa draw: the raffle draws a Secret Santa from a future block: each person opens their own link and sees only who they give to. No wallet, no sign-up. Upgrade to Raffle and giveaway with provably fair winners. [Page](https://koinos-tools.pages.dev/raffle/), [code](tools/raffle/src/santa.js) | Make your own | upgrade | live |
| 150 | 159 | QR codes for anything: pay me links can make a QR code for any link or text too, not only payments, with "get paid in KOIN" one click away. Upgrade to Pay me links. [Page](https://koinos-tools.pages.dev/pay-links/), [code](tools/pay-links/src/qr-text.js) | Wallet | upgrade | live |
| 151 | 160 | Is this message a scam?: official links checks a whole message, not only a link: paste a text, email or DM and it points out common scam signs (urgency, fake support, seed phrase asks) and any link that isn't on the official list. Works for any scam, not only crypto. Upgrade to Official links. [Page](https://koinos-tools.pages.dev/official-links/), [code](tools/official-links/src/message-check.js) | Wallet | upgrade | live |
| 152 | 161 | Proof of when: drop in a file (a song, a design, a contract): only its fingerprint goes on Koinos, the file never leaves your computer, and you get a link that proves you had it by that date. Signed in your own wallet (Kondor or Pocket Signer) for a little Mana and 0.00000001 KOIN; anyone can check the link. [Page](https://koinos-tools.pages.dev/proof-of-when/), [code](tools/proof-of-when/) | Wallet | tool | live |
| 153 | 162 | Game night helpers: fair game helpers gets an everyday mode for game nights: flip a coin, roll dice, pick teams or whose turn, all from a Koinos block so nobody can cheat. No wallet needed. Upgrade to Fair game helpers. [Page](https://koinos-tools.pages.dev/fair-game-helpers/), [code](tools/fair-game-helpers/src/game-night.js) | Play | upgrade | live |
| 154 | 163 | Scam text quiz: spot the fake gets an everyday edition with real-looking scam texts, emails and DMs (fake parcel, fake bank, fake support) instead of tokens. For families and older relatives; shareable score. Upgrade to Spot the fake. [Page](https://koinos-tools.pages.dev/spot-the-fake/), [code](tools/spot-the-fake/src/everyday.js) | Play | upgrade | live |
| 155 | 164 | Certificates for classes and events: a teacher, club or event gives each person a certificate link that anyone can check, with no crypto words. Built on the Game kit's badges, so nothing new goes on chain. | Make your own | tool | removed |
| 156 | 165 | Bracket maker: the raffle family gets brackets for sports, games and office pools, seeded fairly from a future block and shareable as a link. No wallet needed. Upgrade to Raffle and giveaway with provably fair winners. [Page](https://koinos-tools.pages.dev/raffle/), [code](tools/raffle/src/bracket.js) | Make your own | upgrade | live |
| 157 | 166 | Split the bill, plain calculator: split the bill works as a plain calculator with no wallet; paying a share in KOIN is one optional button. Upgrade to Split the bill. [Page](https://koinos-tools.pages.dev/split-bill/), [code](tools/split-bill/src/calculator.js) | Wallet | upgrade | live |
| 158 | 167 | Classroom pack: a printable lesson plan so teachers can use the picture book to teach how online money works and how to spot scams, with the scam text quiz as a class game. [Page](https://koinos-tools.pages.dev/classroom-pack/), [code](tools/classroom-pack/) | Wallet | guide | live |
| 159 | 168 | Vortex bridge exploit replay: replays the December 10, 2026 Vortex bridge exploit on the Koinos side: when it happened, the path the KOIN took in and out, a short animated replay, and automatic safeguards that would have stopped or limited it. [Page](https://koinos-tools.pages.dev/vortex-exploit/), [code](tools/vortex-exploit/) | Network | tool | live |
| 160 | 169 | Wallet profile: type or search any address to see its profile: KOIN, VHP, Mana and tokens, liquidity in A Few Pools and KoinDX pools, its @names, the Koinos Tools contracts it runs (with a link to manage each) and whether it makes blocks. Your own wallet gets buttons to act; everyone else's is read only. [Page](https://koinos-tools.pages.dev/wallet-profile/), [code](tools/wallet-profile/) | Wallet | tool | live |
| 161 | 170 | Tax splitter: a launch token's tax can go to a sealed tax splitter that shares it out by fixed shares forever: rewards for a staking pool, a wallet, or a burn. Anyone can run it once an hour; nobody can take the tax another way. Upgrade to Launch a token. [Page](https://koinos-tools.pages.dev/token-launch/), [code](tools/token-launch/src/splitter.js) | Developer | upgrade | live |
| 162 | 171 | DAO wallet: a community's own wallet with no key: holders lock tokens to vote on one payment at a time, and after a passed vote and a waiting time anyone can press Pay. Caps per payment and per 30 days, sealed for good. [Page](https://koinos-tools.pages.dev/dao-wallet/), [code](tools/dao-wallet/) | Make your own | tool | live |
| 163 | 172 | Dot Domino: a 30-second game: tap once and the pop spreads from dot to dot. Send a friend the same dots and dare them to beat your score. No wallet, no sign-up. [Page](https://koinos-tools.pages.dev/dot-domino/), [code](tools/dot-domino/) | Play | tool | live |
| 164 | 173 | Think Alike: ten quick picks between two pictures. Send it to a friend, and see how many picks match when they play. No wallet, no sign-up. [Page](https://koinos-tools.pages.dev/think-alike/), [code](tools/think-alike/) | Play | tool | live |
| 165 | 174 | Copy My Shot: flick a ball off the walls into the hoop, then send the same shot to a friend, who must make it too. No wallet, no sign-up. | Play | tool | planned |
| 166 | 175 | Gem Minute: drop matching gems so they join into bigger ones for 60 seconds. Your friend gets the same gems in the same order. No wallet, no sign-up. [Page](https://koinos-tools.pages.dev/gem-minute/), [code](tools/gem-minute/) | Play | tool | live |
| 164 | 173 | Think Alike: ten quick picks between two pictures. Send it to a friend, and see how many picks match when they play. No wallet, no sign-up. | Play | tool | planned |
| 165 | 174 | Copy My Shot: flick a ball off the walls into the hoop, then send the same shot to a friend, who must make it too. No wallet, no sign-up. [Page](https://koinos-tools.pages.dev/copy-my-shot/), [code](tools/copy-my-shot/) | Play | tool | live |
| 166 | 175 | Gem Minute: drop matching gems so they join into bigger ones for 60 seconds. Your friend gets the same gems in the same order. No wallet, no sign-up. | Play | tool | planned |
| 167 | 176 | Add a Beat: tap a rhythm that joins a looping song, then send it on. Each friend adds one layer. No wallet, no sign-up. [Page](https://koinos-tools.pages.dev/add-a-beat/), [code](tools/add-a-beat/) | Play | tool | live |

### Build order

Numbers never move, so what gets built next is its own list: `buildOrder` in [`site/tools.json`](site/tools.json)
(a test keeps this list the same). On 2026-12-12 Carl scrapped every item that was not built yet (shown as removed
above; their numbers stay): the work now is making every tool that is left work fully,
including the contracts they need on mainnet. On 2026-12-31 he picked these games to build next:


The same list drives the website and its [table of contents](https://koinos-tools.pages.dev/contents/): it lives in [`site/tools.json`](site/tools.json), and a test
checks that this table and that file agree (order, number, group and status). Every planned item is
listed here as soon as it is planned, and switches to live in the pull request that builds it.
Status is planned, building (a pull request is open) or live. The Group column has six values (Wallet,
Make your own, Developer, Network, Trading, Play). "Make your own" holds the no-coding templates: launch a token and the
contract templates. The website sorts the same tools by what you want to do, in twelve coloured categories (`site/assets/topics.js`).

Orders 11 to 18 were added on 2026-12-05. What each one can reuse from A Few Pools, Knode Games and
the wider Koinos community is in [docs/research/new-tools-sources.md](docs/research/new-tools-sources.md).
The ABI registry comes before the transaction explainer because the explainer needs ABIs to put
contract calls into words.

Orders 20 to 28 were added on 2026-12-05 from Carl's second list. From number 28 on, numbers go up
by one with no gaps, in build order. Orders 28 to 33 (numbers 37 to 42) are the contract templates
that follow the token launch template, added on 2026-12-05.

## Related community work

- [koinos/koinos](https://github.com/koinos/koinos): official Docker setup for running a Koinos node.
- [local-koinos](https://www.npmjs.com/package/@roamin/local-koinos): Roamin's local devnet tool; our local chain kit builds on it.
- [koinos/koinos-contract-standards](https://github.com/koinos/koinos-contract-standards): the official KCS standards (KCS-4 tokens and others).
- [koilib](https://www.npmjs.com/package/koilib): the main JavaScript library for Koinos.
- [KoinDX token list](https://github.com/koindx/token-list): KoinDX's default token list; our verified token list builds on it and names it as a source.
- [docs.koinos.io/resources](https://docs.koinos.io/resources): the official list of community resources.
- [Koinos Nicknames](https://hive.blog/koinos/@jga/nicknames) by Julián González: the on-chain @name contract our name lookup reads.
- [Koinos governance](https://docs.koinos.io/overview/governance): how proposals and block producer votes work.

## Folder layout

| Folder | What goes there |
|---|---|
| `site/` | The website (Cloudflare Pages, https://koinos-tools.pages.dev). `site/index.html` is the hub; each tool gets its own folder, like `site/allowances/`; `site/book/` is the picture book. |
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
npm run test:chain    # end-to-end test of the local chain, plus the ignored-failure check every busy lock relies on (needs Docker)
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
2. On this repo's GitHub page (https://github.com/bawcejawn/Koinos-Tools), click the green **Code** button, then
   **Download ZIP**.
   Right-click the ZIP in your Downloads folder and choose **Extract All…**, then **Extract**.
3. Open the extracted folder, click the address bar at the top of the window, type `cmd`
   and press **Enter**. A black command window opens in that folder.
4. Type `npm ci` and press **Enter** (only the first time). It installs the pinned libraries.
5. Type `npm test` and press **Enter**. You should see `pass` lines and `fail 0` at the end.
6. Type `npm run serve` and press **Enter**, then open http://localhost:8080 in your browser
   to see the website. Press **Ctrl+C** in the command window to stop it.

There is no CI server and no GitHub Actions, on purpose (2026-12-12). Tests still run before anything is merged
and before anything is published: pull requests are tested in a cloud workspace (`npm test`, and `npm run full-check`
for chain and page changes), and a jobs runner on the owner's PC takes only `main`, in a fresh copy, runs `npm test`,
and publishes only when every test passes. `npm run build:pages` does the same by hand (see [SECURITY.md](SECURITY.md)).

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) first,
and report security problems as described in [SECURITY.md](SECURITY.md).

## License

[MIT](LICENSE)
