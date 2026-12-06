# The next 100 Koinos Tools items (ideas for Carl to pick)

Made 2026-12-06 from Carl's whole-chain scan (mainnet up to block 41,649,700, saved in
[`tools/chain-memory/`](../../tools/chain-memory/)). **Nothing here is on the site roadmap yet.** Carl picks
the numbers to build or skip; picked ideas then join `README.md` and `site/tools.json` as `planned`, at the
end, with the next free roadmap number (58 onward). So "Idea 7" here is not "item 7" on the site.

## Carl's picks (2026-12-06)

Carl kept 50 ideas to build now, in this order, after roadmap item 34 (Chain memory). They are on the roadmap
as items 58 to 107. The other 50 are phase 2, to revisit later. Contract templates all went to phase 2;
idea 32 (Mana sponsor for any app) is the first to bring back. Carl builds with the project threads only (no
Claude Code on his PC for now), so ideas 2 and 48 read public nodes from a GitHub Action instead of his node.

| Idea | Roadmap item | Name | Kind |
|---|---|---|---|
| 1 | 58 | Names for every code family | upgrade |
| 2 | 59 | Every contract's functions saved | upgrade |
| 3 | 60 | Chain memory keeps itself fresh | upgrade |
| 4 | 61 | Contract finder | tool |
| 5 | 62 | Who made this token? | upgrade |
| 6 | 63 | Look-alikes from the whole chain | upgrade |
| 7 | 64 | Every token, graded | tool |
| 9 | 65 | New on Koinos | tool |
| 10 | 66 | Koinos facts for AI helpers | upgrade |
| 12 | 67 | Dead or alive? | upgrade |
| 13 | 68 | Contract safety check | tool |
| 14 | 69 | Address poisoning alarm | upgrade |
| 15 | 70 | Official links | tool |
| 16 | 71 | Report a scam | tool |
| 20 | 72 | Revoke many at once | upgrade |
| 21 | 73 | Wallet trust check | upgrade |
| 22 | 74 | Same code as a known scam | upgrade |
| 23 | 75 | Approval alerts | upgrade |
| 27 | 76 | Pre-deploy checklist | tool |
| 28 | 77 | Shop checkout screen | tool |
| 29 | 78 | Receipts | upgrade |
| 30 | 79 | Yearly tax report | tool |
| 33 | 80 | My Koinos card | tool |
| 38 | 81 | Clean up tiny balances | tool |
| 39 | 82 | Scan a QR with the camera | upgrade |
| 40 | 83 | Price alerts | upgrade |
| 41 | 84 | Daily wallet summary | upgrade |
| 45 | 85 | Which wallet should I use? | guide |
| 46 | 86 | Token profile page | tool |
| 47 | 87 | Token logos | upgrade |
| 48 | 88 | Holder snapshot at a block | upgrade |
| 54 | 89 | NFT viewer | tool |
| 63 | 90 | Treasury view | tool |
| 64 | 91 | Price history for any token | tool |
| 65 | 92 | Every pool, not only KOIN pools | upgrade |
| 66 | 93 | Top tokens this week | tool |
| 68 | 94 | Price impact warning | upgrade |
| 71 | 95 | Old KoinDX pool shares finder | upgrade |
| 72 | 96 | Token price embed | tool |
| 73 | 97 | Burn pool comparison | tool |
| 74 | 98 | Producer report cards | upgrade |
| 75 | 99 | KOIN supply over time | tool |
| 77 | 100 | Governance alerts | upgrade |
| 81 | 101 | Starter app | tool |
| 82 | 102 | Code cookbook | guide |
| 84 | 103 | Event decoder | tool |
| 85 | 104 | Mana cost report for a contract | tool |
| 88 | 105 | Batch reads for apps | upgrade |
| 93 | 106 | Plain-word glossary | guide |
| 99 | 107 | Get KOIN safely | guide |

Phase 2: 8, 11, 17, 18, 19, 24, 25, 26, 31, 32, 34, 35, 36, 37, 42, 43, 44, 49, 50, 51, 52, 53, 55, 56, 57, 58,
59, 60, 61, 62, 67, 69, 70, 76, 78, 79, 80, 83, 86, 87, 89, 90, 91, 92, 94, 95, 96, 97, 98, 100.

## What the scan found

- **1,739 contracts** ever uploaded, with **3,062 uploads** in all. **180** were upgraded at least once; one
  was uploaded 135 times. Most were uploaded once and never changed.
- Only **329 different codes**. Four codes make up most of the chain: 653, 211, 204 and 186 copies.
- **973** contracts answer like a token. **664** of them are KoinDX pool shares (one per KoinDX pair), so
  there are **309** other tokens. Our verified token list checks 134 of them.
- Many tokens share a famous name: 4 called BTC, 4 ETH, 2 USDT, 7 TEST. KOIN and VHP each also have an
  old genesis contract, so "the KOIN" needs care too.
- Activity went quiet for months and came back: about 195 new contracts since block 38 million.

## How to read the list

- Highest priority first. Each idea is one pull request, unless it says "upgrade" (a change to a tool we
  already have, so there is no second tool doing the same job).
- **Kind**: *Data* (open files and pages built from chain memory), *Tool* (a new page), *Upgrade*,
  *Template* (a contract people deploy; needs an independent review and Carl deploys it himself), *Guide*.
- **Who**: *Thread* = a project thread builds it in the cloud. *Carl's CC* = Claude Code on Carl's own PC,
  because it needs his node (reads only) or his accounts. *Both* = Carl's CC gathers the data, a thread
  builds the page.
- Rules kept everywhere: no block explorers, no launchpads or token sales, A Few Pools first for swaps,
  liquidity, escrow and cross-chain (link only), never KoinCity, everything free.

## A. Chain memory first (it powers most of the rest)

Do first: roadmap **item 34, Chain memory** (already planned): the page and open files for every contract.

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 1 | Name every code family | A plain name for each of the 329 codes (KoinDX pair, token template, NFT, game...) | Turns 1,739 addresses into "what is this?" answers on every page | Data | Both |
| 2 | Every ABI saved | Read the ABI of all 1,739 contracts once and save them (the from-index tool exists) | Lets every tool decode any contract's calls and events | Data | Carl's CC |
| 3 | Chain memory keeps itself fresh | A free daily GitHub Action that adds new uploads from public nodes | The memory never goes stale and Carl never reruns the scan | Data | Thread |
| 4 | Contract finder | Type a name, symbol or function ("stake"), get matching contracts with plain labels | Find things without an explorer | Tool | Thread |
| 5 | Who made this? | For any contract: the wallet that uploaded it and everything else that wallet made | The best early warning for copy-paste scams and serial rug pulls | Upgrade (report card) | Thread |
| 6 | Look-alikes from the whole chain | Feed every same-name token (4 BTC, 4 ETH...) into the token list and scanner | Stops people buying the wrong "BTC" | Upgrade (token list) | Thread |
| 7 | Every token, graded | Run the token report card on all 309 tokens and publish the grades | One place to see which tokens are safe, dead or risky | Data | Thread |
| 8 | Upgrade history for every contract | Extend the upgrade page from a watch list to all 180 upgraded contracts | Shows who can still change the code you rely on | Upgrade (upgrades) | Thread |
| 9 | New on Koinos | A daily list of new contracts with plain labels, plus an RSS feed and email recipe | People see new projects (and new scams) the same day | Tool | Thread |
| 10 | Chain memory for AI helpers | One machine-readable "Koinos facts" pack (system contracts, gotchas, families, ABIs) | Claude Code and other helpers answer Koinos questions correctly | Data | Thread |
| 11 | Koinos by the numbers | Charts: contracts per month, tokens, pools, upgrades, the quiet months and the comeback | A shareable picture of the chain's real activity | Tool | Thread |
| 12 | Dead or alive? | For any token or contract: last time it was used, holders still there | Saves people from buying into abandoned projects | Upgrade (report card) | Thread |

## B. Safety

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 13 | Contract safety check | For any contract (not only tokens): can someone mint, pause, block wallets or upgrade it? | Know the risks before you approve or deposit | Tool | Thread |
| 14 | Address poisoning alarm | Flags wallets in your history that look like your real contacts (same first and last letters) | A common trick that empties wallets on every chain | Upgrade (address book) | Thread |
| 15 | Official links list | Checked website, socials and contracts for every Koinos project | Fake sites are the number one way people lose coins | Data | Thread |
| 16 | Report a scam | A simple GitHub form; checked reports feed the scanner and report card | The community warns each other in one trusted place | Tool | Thread |
| 17 | Upgrade timelock template | A contract add-on that makes upgrades wait 48 hours after they are announced | Users get time to leave before a bad upgrade lands | Template | Thread |
| 18 | Backup wallet (inheritance) | If a wallet is unused for months, a chosen backup wallet can claim it | Coins are not lost forever if someone dies or loses a key | Template | Thread |
| 19 | Safe wallet with limits | A smart wallet with a daily spending limit and a trusted friend to recover it | Limits the damage if a key is stolen | Template | Thread |
| 20 | Revoke many at once | Cancel several risky approvals in one signature | Cleaning up should take one click, not ten | Upgrade (allowances) | Thread |
| 21 | Wallet trust check | Before a deal: wallet age, activity, scam reports, @name | Helps in escrow and person-to-person deals (escrow itself stays on A Few Pools) | Upgrade (address book) | Thread |
| 22 | Same code as a known scam | Warns when a contract's code matches one already reported | Scammers reuse code; one report protects everyone | Upgrade (scanner) | Thread |
| 23 | Approval alarm by email | Email when your wallet gives a new approval | You notice a bad approval before it is used | Upgrade (alert recipes) | Thread |
| 24 | Source check for every family | Try to match each code family to public source code | "Verified source" for far more contracts | Data | Both |
| 25 | Big holder moves | Alert when a token's top holders sell or move a large share | Early sign of a dump | Upgrade (alert recipes) | Thread |
| 26 | Safety badge for projects | An embeddable badge: verified source, no hidden owner powers, lock in place | Honest projects can prove it on their own sites | Tool | Thread |
| 27 | Pre-deploy checklist | Checks a contract before upload for the Koinos traps we found (1 KB buffer, authority, allowances) | Fewer broken or unsafe contracts reach mainnet | Tool | Thread |

## C. Everyday payments and wallets

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 28 | Shop checkout screen | A tablet page for a shop: type the price, show a QR, it turns green when paid, daily total | Lets a bakery take KOIN today (built on Pay me links) | Tool | Thread |
| 29 | Receipts | A printable receipt for any payment, with the memo and a link to check it | Shops and customers need proof of payment | Upgrade (pay links) | Thread |
| 30 | Yearly tax report | Every buy, sell, swap and payment for a year as a spreadsheet, with prices then | Everyone who uses crypto must report it | Tool | Thread |
| 31 | Recurring payments | Allow a fixed amount each month to one address; cancel any time | Subscriptions, rent, allowance for kids | Template | Thread |
| 32 | Mana sponsor for any app | A template so an app pays its users' Mana, with strict limits (from the book's sponsor) | New users can start with zero KOIN, Koinos' biggest advantage | Template | Thread |
| 33 | My Koinos card | A one-page profile: @name, address, QR, links, tip button | One link to share instead of a long address | Tool | Thread |
| 34 | Several wallets at once | Watch a family's or a project's wallets together in the portfolio | Real people have more than one wallet | Upgrade (portfolio) | Thread |
| 35 | Portfolio over time | A chart of what a wallet was worth each month | People want to see how they are doing | Upgrade (portfolio) | Thread |
| 36 | Fundraiser goal bar | A goal bar that fills as donations arrive at an address, no contract holds the money | Charities, streamers, community causes | Tool | Thread |
| 37 | Repeat a payout list | Save a list of people and amounts and pay it again next month | Teams, mods and helpers get paid on time | Upgrade (airdrop) | Thread |
| 38 | Clean up tiny balances | Shows leftover small tokens and opens A Few Pools swaps to turn them into KOIN | Tidies wallets, sends volume to A Few Pools | Tool | Thread |
| 39 | Scan a QR with the phone camera | Pay me links and addresses open from the camera | Paying in person must be fast | Upgrade (pay links) | Thread |
| 40 | Price alerts | Email when KOIN or a token crosses a price | Most-asked feature in every wallet | Upgrade (alert recipes) | Thread |
| 41 | Daily wallet summary | An email each day: what came in, what went out, approvals | Peace of mind without checking | Upgrade (alert recipes) | Thread |
| 42 | Share an address book | Send your saved, checked contacts to a friend or teammate as a file | A team checks addresses once, everyone sends safely | Upgrade (address book) | Thread |
| 43 | Pocket money for kids | A parent sends a weekly amount the child can spend, with limits | A real family use, built on recurring payments | Template | Thread |
| 44 | Pay several people in one go | Pay 2 to 10 people different amounts in one signature | Koinos does many actions in one transaction; few apps use it | Upgrade (pay links) | Thread |
| 45 | Which wallet should I use? | Kondor, Koin Vault and others compared in plain words | Choosing a wallet is a beginner's first question | Guide | Thread |

## D. Tokens, communities and NFTs (no launchpads, no sales)

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 46 | Token profile page | A project's page: logo, links, verified contract, holders, A Few Pools pools; the owner proves it with a signed message | One trusted page per token instead of scattered posts | Tool | Thread |
| 47 | Token logos | An open logo list for every token, added by the token's owner | Wallets and apps show logos instead of blank circles | Data | Thread |
| 48 | Holder snapshot at a block | The holders of a token at any past block, as a file | Fair airdrops and votes ("held before block X") | Upgrade (token holders) | Both |
| 49 | Share rewards with holders | Send KOIN to holders in proportion to what they hold | Projects reward their community fairly | Upgrade (airdrop) | Thread |
| 50 | Build a list from chain rules | "Held token X, voted in poll Y, used A Few Pools" becomes a wallet list | Feeds airdrops, claims and holders-only pages | Tool | Thread |
| 51 | Holders-only page | A page section that opens only for holders of a token (signed message, no coins moved) | Communities reward members without a server | Tool | Thread |
| 52 | Burned supply tracker | How much of a token was burned or locked, with proof | Supply claims become checkable | Upgrade (token holders) | Thread |
| 53 | NFT collection template | Make an NFT collection; owner mints or gives away, no sale page | Art, badges and passes on Koinos | Template | Thread |
| 54 | NFT viewer | See the NFTs a wallet holds, with pictures | People want to see what they own | Tool | Thread |
| 55 | Send or gift an NFT | Send an NFT, or make it a gift link | NFTs as gifts, tickets, prizes | Upgrade (gift links) | Thread |
| 56 | Event tickets and check-in | NFT tickets plus a door page that scans and marks them used | Real meetups and events | Tool | Thread |
| 57 | Badges for doing things | Non-transferable badges ("first swap", "voted") anyone can check | Fun, and proof of real community activity | Template | Thread |
| 58 | Community leaderboard | Top holders, voters and helpers of a token, by public data | Recognition keeps communities active | Tool | Thread |
| 59 | Project updates feed | A token owner posts updates, signed by the owner's wallet | Holders know an update is really from the team | Tool | Thread |
| 60 | Name gifts | Make an @name for someone and send it as a gift | A friendly first step for new users | Upgrade (names) | Thread |
| 61 | Event claim codes | A stack of one-time QR codes to hand out at a meetup or stream | Easy, fair giveaways in person | Upgrade (gift links) | Thread |
| 62 | Vote with locked tokens | Polls where voting power comes from tokens in a token lock | Long-term holders get a fair voice | Upgrade (community polls) | Thread |
| 63 | Treasury view | A project's wallets, locks and multisig in one plain page | Holders can see the project's money is safe | Tool | Thread |

## E. Prices and trading (A Few Pools first, link only)

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 64 | Price history for any token | A price chart from past A Few Pools and KoinDX swaps | People want to see a price before they buy | Tool | Both |
| 65 | Every pool, not only KOIN pools | Depth and drain warnings for every A Few Pools pair and all 664 KoinDX pairs | Shows where swaps are safe | Upgrade (pool depth) | Thread |
| 66 | Top tokens this week | Most traded, most new holders, biggest movers | Discovery, with A Few Pools buttons | Tool | Thread |
| 67 | Whale watch | Large swaps and transfers in a simple feed | Big moves are news to holders | Tool | Thread |
| 68 | Price impact warning for apps | A snippet that warns "this swap moves the price 12%" before signing | Stops painful mistakes on thin pools | Upgrade (swap quote) | Thread |
| 69 | Limit order alerts | "Tell me when I can swap at this price" by email, then an A Few Pools link | A limit order without a new exchange | Upgrade (alert recipes) | Thread |
| 70 | Pool share history | Your share of swap fees in a pool over time | People want to see how their pool share did | Upgrade (liquidity positions) | Thread |
| 71 | Old KoinDX pool shares finder | Finds forgotten KoinDX pool shares in any wallet and shows how to take them out | Money people forgot they have | Upgrade (liquidity positions) | Thread |
| 72 | Token price embed | A small live price box for any website | Projects show their price; A Few Pools gets the link | Tool | Thread |

## F. Network, VHP and governance

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 73 | Burn pool comparison | Compare the public burn pools: share, fees, payouts, history | Most KOIN holders burn through a pool and cannot compare them | Tool | Thread |
| 74 | Producer report cards | Each block producer: blocks made, missed, uptime, history | Pick reliable producers, keep the network healthy | Upgrade (health board) | Thread |
| 75 | KOIN supply over time | KOIN, VHP, burned share and new KOIN each month | Answers "how much KOIN is there" with proof | Tool | Thread |
| 76 | Chain settings history | When Mana prices, limits and rewards changed, and by which proposal | Explains why fees or rewards moved | Data | Both |
| 77 | Governance alerts | Email when a new proposal appears or a vote ends | Holders and producers never miss a vote | Upgrade (alert recipes) | Thread |
| 78 | Proposal checker | Shows what a governance proposal's code would change, in plain words | Producers vote knowing what they approve | Upgrade (governance) | Thread |
| 79 | Run a node guide | One-line Windows setup for a Koinos node with health check | More nodes, more independence | Guide | Carl's CC |
| 80 | Node uptime history | Weeks of node and producer uptime from the scheduled checks | Spot nodes that are often down | Upgrade (health board) | Thread |

## G. For developers

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 81 | Starter app | A small ready app: connect Kondor, read, send with sign preview, all tested | A new builder has a working app in minutes | Tool | Thread |
| 82 | Code cookbook | 40 tiny copy-paste recipes (read a balance, send, approve, read events) | Answers the questions builders ask every day | Guide | Thread |
| 83 | Typed client maker | Turns any saved ABI into a ready, typed JavaScript client | Fewer mistakes calling contracts | Tool | Thread |
| 84 | Event decoder | Decode any contract's events using saved ABIs | Apps and alerts understand what happened | Tool | Thread |
| 85 | Mana cost report for a contract | Run each function on the local chain and list its Mana cost | Builders price their app before launch | Tool | Thread |
| 86 | Contract test kit | Our local chain and fuzz helpers packaged for any project | Every Koinos builder can stress-test like we do | Tool | Thread |
| 87 | Game session keys | A template that lets a game key sign only small, chosen actions | Games without a wallet pop-up on every move | Template | Thread |
| 88 | Batch reads for apps | One helper that reads many balances and contracts in few calls | Faster pages, less load on public nodes | Upgrade (koilib fixes) | Thread |
| 89 | Verified source badge | A badge for a project's README that links to its source check | Builders show their code is what runs | Upgrade (source verification) | Thread |
| 90 | Open datasets | Monthly files of chain memory (contracts, tokens, pools, upgrades) for analysts | Researchers and AI tools can study Koinos | Data | Both |
| 91 | Smart wallet tester | Try authority rules (who may sign what) on the local chain | Koinos' smart wallets are powerful but confusing | Tool | Thread |
| 92 | Koinos for EVM builders | Ethereum ideas side by side with Koinos (approve, gas vs Mana, events) | Brings builders from other chains | Guide | Thread |

## H. Learning, reach and polish

| # | Idea | What it is | Why it matters | Kind | Who |
|---|---|---|---|---|---|
| 93 | Plain-word glossary | Mana, VHP, burn, authority and more, one sentence each with a picture | Every beginner trips on the words | Guide | Thread |
| 94 | Install the hub as an app | Make the site installable on phones and PCs, works offline for reading | Feels like an app, opens in one tap | Upgrade (site) | Thread |
| 95 | Other languages | Spanish first, then others, for the hub and the most-used pages | Most of the world does not read English | Upgrade (site) | Thread |
| 96 | Short how-to clips | Automatic short videos of each tool being used, made by our browser tests | Watching is easier than reading | Upgrade (site) | Thread |
| 97 | RSS feeds | Feeds for new tokens, upgrades, proposals and alerts | People follow Koinos in the apps they already use | Tool | Thread |
| 98 | Ecosystem map | A picture of every live Koinos project, by type, with checked links | Newcomers see the whole ecosystem at once | Tool | Thread |
| 99 | Get KOIN safely | Where to buy KOIN, how to move it in, and the traps to avoid | The first step for every new user | Guide | Thread |
| 100 | Accessibility pass | Screen readers, keyboard, contrast and large text on every page | Tools for everyone means everyone | Upgrade (site) | Thread |

## Not on this list, on purpose

Block explorers (there are about 3), launchpads and token sales, a swap or pool of our own (A Few Pools does
those), lotteries and prediction markets (gambling rules), anything that needs a paid server, and anything
that sends people to KoinCity.
