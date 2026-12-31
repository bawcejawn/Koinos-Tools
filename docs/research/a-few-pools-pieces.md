# A Few Pools pieces: polls, stakes, pool shares, known contracts, price, swap links, pool depth

What already exists for each piece Carl asked to bring over from A Few Pools (2026-12-06), what we reuse,
and why each is built the way it is. Each item gets its section in the pull request that builds it.

Licensing (Carl, 2026-12-06): A Few Pools is all rights reserved. Code is copied only from parts Carl has
released under MIT in writing; everything else is rebuilt from a description or links to afewpools.com.
Nothing from its trading bot, its keys or its audit is used.

## Item 45: Community polls

**What exists.** Carl's A Few Pools Roadmap votes contract (`contracts/votes`, read at commit fc92024): one
thumbs up or down per wallet on each "Coming next" item of the A Few Pools roadmap page, with an optional
token-weighted mode, a rule that locks at the first vote, a public recount and a two-key upgrade. It serves one
site and one owner. Julián González's [gov-poll](https://github.com/joticajulian/gov-poll) (MIT, 2023) is a poll
for chain governance weighted by block producers' VHP, a different audience. Our [DAO voting](../../tools/dao-voting/)
is a binding vote with locked tokens. Nothing lets any community run free one-wallet polls of its own.

**What we reuse.** The design of the A Few Pools votes contract, rebuilt as our own code: the two modes, the rule
fixed at the first vote, recount by anyone, the two-step owner hand-over and the two-key upgrade (owner
announcement, then one upload within 24 hours paid by the owner and signed by the contract's own key). The
check that `initialize` is signed by the contract key is the part Carl released under MIT for Koinos Tools
(2026-12-05). The direct-call check and the reentrancy lock come from our DAO voting contract.

**Design, and why.**

- One contract per community, like DAO voting, so each community owns its poll and nobody else can add to it.
  The owner can be a 2-of-3 multisig: owner actions accept a direct call or the owner's own smart wallet.
- Questions are numbered (1, 2, 3...) with the text stored on chain, so the page can list them and links can
  point at one (`?item=3`); A Few Pools used short ids because its page held the text.
- Free: no fee, no tokens held. A vote costs only Mana. A wallet can change or take back its vote any time.
- Token-weighted questions (mode 1) are advisory: the balance is read when the wallet votes, tokens can move
  afterwards, and anyone can recount a voter. A binding token vote is DAO voting; the page says which is which.
  A token runs its own code inside the voter's transaction, so on mainnet a token off the verified list needs a
  ticked risk box, as on every other page.
- Upgrades need two keys so a single stolen key can't change the code, and the page warns everyone while an
  upload window is open. The page only accepts poll code whose fingerprint this repo published, so a poll whose
  code changed is refused until that build is published here.

## Item 46: KoinCity stakes viewer

**What exists.** KoinCity (its site has since closed) ran staking pools (stake one token, earn another) and token locks
on Koinos mainnet. Its own site shows a wallet's stakes once that wallet is connected. A Few Pools shows KoinCity
stakes for any address (`afewpools.com/?view=koincity`). Nothing checks the reward tokens against a verified list,
and there is no open code API for it.

**What we reuse.** Nothing from A Few Pools' code. The two contracts' public ABIs on mainnet (read 2026-12-06) give
the entry points and field numbers; this tool's own small reader decodes them by hand. Pages and the code link to
A Few Pools (first) and KoinCity for claiming, unstaking and swapping.

**Design, and why.**

- Read only, two node calls (`chain.get_chain_id`, `chain.read_contract`), through the wallet scanner's read-only
  `rpc`. No ABI from the chain is ever turned into a decoder (koilib CVE-2026-41242).
- Stakes: `getTotalStakes`, then `getStakes` newest first in pages of 8 (a page of 48 runs out of compute on
  mainnet). Pools are kept when the address has tokens staked, rewards waiting or rewards claimed before.
- Locks: `getMyTokenLocksCount`, then `getMyTokenLocks` by 1-based position. The contract lists a lock under its
  receiver and under its token, so only locks this address receives are kept.
- Reward tokens are checked with the token list's `checkToken`: copies in red. Many KoinCity pools name KOIN by
  its old contract address (the KOIN look-alike on the token list), which no longer answers `balance_of` while
  the staking contract holds real KOIN, so the page says that plainly instead of calling it a copy.
- KoinCity is only on mainnet. Under Advanced, the local test chain (or another node) takes the addresses of
  test copies of the two contracts. Tests use real mainnet answers captured 2026-12-06 and a pretend node that
  answers in the same layout, in Node and in a real browser.

## Item 47: Liquidity positions

**What exists.** A Few Pools and KoinDX each show a connected wallet's pool shares in their own apps. The
[portfolio](../../tools/portfolio/) counts tokens but not pool shares. We found no page that shows both venues for
any address, and none that compares a share with "if you had just held".

**What we reuse.** Nothing from A Few Pools' code. Its pool contract's public read calls (`get_pool`,
`get_shares`) and its `pool.liquidity_event`, and KoinDX's pair calls and `core.mint_event` / `core.burn_event`,
were read from their ABIs and real mainnet receipts (2026-12-06). The wallet history tool reads the history.

**Design, and why.**

- Read only. Pools checked: the main pairs of both venues, plus every pool the address's newest 1,000 history
  entries show it adding to or taking from.
- "If you had just held" = what went in minus what came out, priced at today's pool price, next to the share now
  at the same price. It is shown only when the history explains every share held now (net shares from the
  events equal the shares on chain); shares sent in or out, or a history too long to read, give a plain reason
  instead of a wrong number. Checked against a real A Few Pools position on mainnet.
- Value in KOIN when the pool holds KOIN (then vUSDT, vUSDC, VHP, vETH).
- A Few Pools comes first in the list and in the buttons (Swap on A Few Pools, add or take out liquidity there);
  KoinDX is shown second. A test chain takes pasted test copies of both kinds of pool.

## Item 48: Known contracts list

**What exists.** This repo's upgrade watch list watches some app contracts for upgrades, and its ABI registry says
how to call them; the wallet scanner had two app names written into its code. Explorers label a few addresses on
their own pages. We found no open, machine-readable list of app contracts with their code fingerprints.

**What we reuse.** Nothing from A Few Pools' code: its contract addresses come from its public site settings,
and every fingerprint was read from mainnet with `get_contract_metadata` (2026-12-06). The A Few Pools Roadmap
votes contract is not on mainnet yet; it is added when Carl deploys it.

**Design, and why.**

- A small standard, `koinos-known-contracts/1` (`standards/known-contracts`), and one file on the site. Fields:
  address, name, project, kind, site, code fingerprint, whether the owner updates it often, and the day checked.
- A Few Pools comes first. Its contracts are marked "updated often" (Carl ships upgrades continuously), so a new
  fingerprint is printed as "update the list", not raised as an alarm; other contracts changing code fail the
  weekly check.
- The wallet scanner reads the file with its other lists, so the scanner, wallet history and preview before
  signing show these names. Names must match the watch list and the ABI registry where they overlap (a test).

## Item 49: KOIN price in US dollars

**What exists.** Price sites list KOIN from centralized exchanges, not from Koinos pools. A Few Pools and KoinDX
each show their own pool's price. This repo's portfolio already priced KOIN from two KoinDX pools, and the fair
price tool has the rules for joining many pools (`aggregate()`, released under MIT from A Few Pools with PR 18).
We found no page that joins the stablecoin pools of both venues and shows which pools fed the number.

**What we reuse.** The fair price tool's `aggregate()` (weighted median, $100 floor, 15% outlier rule, $500
"thin" line), and the pool read calls already written for the liquidity positions tool. Nothing else from
A Few Pools' code. Real answers from all four pools were captured on mainnet (2026-12-06) for the tests.

**Design, and why.**

- Pools: KOIN/vUSDT and KOIN/vUSDC on A Few Pools, then on KoinDX. vUSDT and vUSDC are bridged one to one, so a
  pool's price is a dollar price. Each pool counts by the dollars in it (both sides).
- Changed 2026-12-31: the Vortex bridge that made vUSDT and vUSDC was hacked on 2026-12-10 and its Koinos contract was
  paused on 2026-12-12 (block 41,859,054), so neither can be counted as $1. The pages show no dollar value until a person
  turns `DOLLARS_OK` back on in `tools/koin-usd-price/src/dollars.js` (what must be true first is written there).
- Thin or drained pools (under $100) and pools far from the middle are left out, each with its reason, so a
  drain like the KOIN/vUSDT one on 2-3 Dec cannot move the number. Under $500 counted in all, the page says
  "thin".
- Spot reserves, read now. The fair price tool averages over time but no mainnet pool offers that yet.
- A Few Pools first in the list and the buttons (Swap on A Few Pools). A test chain takes pasted test copies
  of both kinds of pool.

## Item 50: Swap links and swap box

**What exists.** A Few Pools has its own swap page and a swap box made to sit in other sites
(afewpools.com/embed.html). Both read the tokens and amount from the web address. We found no page that helps
people make these links without typing token addresses.

**What we reuse.** Nothing from A Few Pools' code. Only its public link format, read from its site
(2026-12-06): `from`, `to` (a symbol or a token address), `amount`, and `theme` for the box. The token list is
A Few Pools' official tokens, each checked against this site's verified token list.

**Design, and why.**

- Links only. The page reads no chain, signs nothing, and the swap always happens on afewpools.com in the
  visitor's own wallet. So it has no test chain choice; the swap quote page covers test chains.
- Tokens are written as addresses, never symbols, so a look-alike token can never be swapped in by name.
- The box snippet is a sandboxed frame (it may run its page and open afewpools.com in a new tab, nothing
  more). On this page the box loads only after a click, so nothing comes from afewpools.com unasked.
- The picture book's swap link now uses the same format (it had the wrong names `in` and `out`).

## Item 51: Pool depth board

**What exists.** A Few Pools and KoinDX each show their own pools and reserves. This repo's swap quote and
portfolio tools read a few pools for prices. We found no page that lists every KOIN pool of both venues side by
side, and nothing that warns when a pool is drained (the KOIN/vUSDT pool lost most of its KOIN on 2-3 Dec 2026).

**What we reuse.** Nothing from A Few Pools' code. Its pool contract's public `get_pool` and KoinDX's pair calls
(`get_tokens`, `get_reserves`), already used by the liquidity positions tool, and the health board's way of
keeping a history without a server. Real answers from every pool were captured on mainnet (2026-12-06) for the
tests: A Few Pools had five KOIN pools that day.

**Design, and why.**

- Which pools: A Few Pools keeps every pool in one contract and has no list call, so KOIN is tried against every
  token on the verified token list. KoinDX: its main KOIN pairs, plus every KoinDX pool token on that list (each
  is a pair). Tokens off the verified list are not read, since they may be fakes.
- History: the website's scheduled job reads the pools every hour, adds one entry (whole KOIN per pool) to
  the history it published last time, and keeps two weeks. No server, no database, free.
- Warning: a pool that held at least 1,000 KOIN and now holds at least 30% less than its highest in the last
  24 hours. The line is checked exactly (no rounding). Small pools swing on one trade, so they get no warning;
  a pool that could not be read is never called drained.
- A Few Pools first in the list, with a "Swap on A Few Pools" link on each of its pools. A test chain takes
  pasted test copies of both kinds of pool (live read only, no history).

## Item 153: A Few Pools links everywhere, counted

**Real-world use.** Carl (2026-12-09) approved every money idea that needs no ad network. A Few Pools is his own site
and earns on swaps, so the best free earner for Koinos Tools is sending people there, and knowing how many it sends.

**What exists (checked 2026-12-09).** A Few Pools' links already take `ref=` (the picture book sends `ref=book`, the
starter app `ref=starter-app`), and `site/assets/viewer.js` already tagged its own links `ref=tools`. About a dozen
buttons written straight into pages had no tag, and links that pages build after loading (report cards, pool depth,
portfolio) depended on each page remembering.

**What we built.** Every A Few Pools link written in a page now carries `ref=tools`, and `site/assets/ref-links.js`
(started by the site shell on every page) tags any link a page makes later, just before it is followed. A link that
already names a `ref` keeps it, so the book and swap links a person makes for their own site are never changed.
`tests/ref-links.test.js` fails if a page or page script adds an untagged link. Nothing is counted or stored on Koinos
Tools: the monthly count is A Few Pools' own visit log, grouped by `ref`, on Carl's side.
