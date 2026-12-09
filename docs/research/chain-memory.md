# Chain memory

## Item 34: Chain memory

**What exists.** Koinos block explorers (about three) show one contract at a time when you already know its
address, but none offers the whole list of contracts as a download, groups contracts by identical code, or
flags tokens that share a famous name. The KoinDX and A Few Pools token lists cover only tokens their owners
added. On other chains the closest thing is a public dataset of every deployed contract, such as Zellic's
"all Ethereum contracts" set (https://www.zellic.io/blog/all-ethereum-contracts); nothing like it was found for
Koinos (web search, 2026-12-06, and the koinos GitHub organisation).

**What we built.** Carl ran our read-only scanner (`npm run contract-scan`, from item 2) on his own full node
over every block of mainnet up to block 41,649,700. The result is kept in `tools/chain-memory/data/mainnet/` as
open files, copied into the site by `npm run build:site`, and shown on a page that looks up any address: when
it was uploaded, every upgrade, other contracts with the same code, and other tokens using the same name.
Labels come only from our own checked files (known contracts list, verified token list), never from what a
token says about itself.

**What we learned.**
- Most of the chain is copies: 329 distinct codes for all contracts, and the four biggest codes cover most of
  them (KoinDX pairs alone are one code).
- A scan that is stopped and started again can write an upload twice. The loader keeps each line once, and a
  test checks the saved file has no repeats.
- KOIN and VHP each have an old genesis contract that still answers with the same name, so "the contract
  called KOIN" is ambiguous; the verified token list holds the live ones.
- The cloud session that builds this site cannot reach public Koinos nodes, so fresh data comes from Carl's
  node or from a GitHub Action (ideas 2 and 3 on the roadmap).

**Safety.** The page reads only this site's files: no node, no wallet, nothing signed. Token names and symbols
come from the chain, so they are shown with `textContent`, never as HTML.

## Item 60: Chain memory keeps itself fresh

**What exists.** Nothing that keeps a Koinos contract list current was found. Our own site already refreshes
data in the Pages build every 30 minutes (health board, Mana costs, pool depth), each step adding to the copy
the site published last time.

**What we built.** `npm run chain-memory:refresh` runs in the same Pages build: it starts from the published
copy (or the repo's copy when that one is missing, damaged or older), reads only irreversible blocks from a
public node, adds new uploads and new contracts, re-reads the code fingerprint and token answer of anything
uploaded again, and writes the three files whole (temporary names first). At most 100,000 blocks per run, so a
long gap is caught up over a few runs.

**Safety.** Read only through the scanner's `readOnlyRpc` (read methods only). A published copy is used only
if it is mainnet, valid, not older than the repo copy and holds every contract the repo copy has; a node that
sends the wrong number of blocks or blocks out of order is refused. If the step fails, the site is published
with the repo's copy and the next run carries on.

## Item 61: Contract finder

**What exists.** Koinos block explorers search by address or transaction id; KoinDX and A Few Pools search
their own token lists. Nothing searched every contract on chain by symbol or name, or showed all the
contracts that share a symbol side by side (web search and the koinos GitHub organisation, 2026-12-06).

**What we built.** A search page over Chain memory (`tools/contract-finder/src/find.js`, pure functions): every
word typed must match the address, token symbol, token name or a name from our checked lists. Order: an exact
address, then verified tokens and known contracts, then exact symbols, then the rest, oldest first; KoinDX pool
share tokens after real tokens. Each result shows "Verified", "N others named X", upgrades and same-code
counts, and opens the contract's past in Chain memory. Filters: tokens, verified, KoinDX pairs, upgraded, no
name yet. Search by function name comes when the contract audit's family data is on the site.

**What we learned.** Four contracts call themselves BTC and exactly one is on our verified list; KOIN has the
live contract and the old genesis one. A search that puts the verified one first with the others flagged is the
simplest guard against buying a look-alike.

## Item 62: Who made this token?

**What exists.** Token checkers on other chains (Token Sniffer, RugCheck, DEXTools) show a token's deployer
and the deployer's other tokens. Koinos explorers show the upload transaction of one contract, but nothing
listed everything one wallet put on chain (web search and the koinos GitHub organisation, 2026-12-06).

**How it works on Koinos.** A contract lives at the address of the key that uploaded it, so "the maker" is
first of all that key. The upload transaction also names a payer: often the same key, sometimes another wallet
that pays for several uploads. That payer is the link between contracts. Chain memory now keeps it for every
upload (`payer` in `uploads.jsonl`): new uploads take it from the block, and older ones are filled in from
`transaction_store.get_transactions_by_id` by the 30-minute refresh, up to 1,500 per run (the first scan did
not save it), only from a transaction we asked for that really uploads that contract.

**What we built.** `whoMade()` in `tools/chain-memory/src/summary.js`, and a "Who made this token?" box on the
token report card (mainnet only): when it was put on chain, who paid, and a trail of every other contract that
wallet uploaded or paid for, each linked to its own report card. Three or more unlisted tokens from one wallet
gives a plain warning. It is not part of the grade: one wallet with several tokens can be an honest project.

**Safety.** Read only, through the same read-only RPC guard (the transaction store read was added to its list).
Payers are checked as addresses before they are kept or shown, and shown as text.

## Item 63: Look-alikes from the whole chain

**What exists.** Our token list's look-alike check compares a token's symbol with the verified tokens only,
and its `lookalikes` section names five copies someone checked by hand. Token checkers on other chains flag
"same name as a known token" the same way. Nothing listed every Koinos token that shares a name (2026-12-06).

**What we built.** `tools/token-list/src/same-names.js` builds `site/token-list/same-names.json` from chain
memory: every name (read the way people read it, `look()`) that two or more tokens share, and any token named
after a famous coin from another chain (Bitcoin, Ether, USDT, USDC and others). KoinDX pool share tokens are left
out (one per pair by design). `checkToken()` uses it when the list carries it as `list.sameNames`: plain
warnings ("3 other tokens on Koinos also call themselves BTC. None of them is on our verified list."), and a
token named ETH, USDT or USDC becomes a look-alike of the bridged vETH, vUSDT or vUSDC. The wallet scanner's site
files include it, so the scanner, report card, portfolio, history, address check, transaction explainer and
airdrop audit all use it; the token list page shows every shared name as a chip. The repo keeps a copy built
from its chain memory (a test checks it is current), and the Pages build rebuilds it from the refreshed memory
every 30 minutes.

**Safety.** No network. A missing or damaged file is left out (validated before use), and every name and
address is shown as text.

## Item 58: Names for every code family

**What exists.** The contract audit (`tools/contract-audit`, PR 119) read the code of 321 of the 329 code
families on mainnet and wrote `site/known-contracts/code-audit.json`: a name, a kind and how sure it is
(`known` from a verified source, a template or a published build; `likely` from the functions the code
answers; `unknown`). Nothing else named Koinos contract codes.

**What we built.** Chain memory and the contract finder read that file. A `known` name labels every contract
that ran the code at scan time (our own token list and known contracts still win); a `likely` name only
describes ("Likely Token, going by the functions its code answers") and never becomes a label. The overview
counts named codes, and the biggest families show their names.

## Item 59: Every contract's functions saved

**What exists.** The same audit lists every function each code answers (`methods`) and saves the ABI each
family was uploaded with (`tools/contract-audit/data/mainnet/abis/`). The plan was a GitHub Action reading
ABIs from a public node; the audit already reads them from the code itself, which also catches functions an
ABI leaves out, so we use it instead of a second copy.

**What we built.** The chain memory look-up shows "What its code is": its name and badge, its powers in plain
words, every function as a chip (each one searches the finder), and "Download the ABI it was uploaded with".
The Pages build copies the ABI files to `lib/contract-audit/abis/`. The contract finder matches a word that is
exactly a function name ("get_pool", "transfer") and marks each result "Answers get_pool".

**Safety.** No network. The audit file is validated (`validateAudit`) before use and left out when damaged;
ABI links only take the `abis/<64 hex>.json` form. ABIs are offered as files to download, never given to
koilib on the page.

## Item 66: Koinos facts for AI helpers

What exists already: Koinos has docs (docs.koinos.io) and SDK READMEs, but no single machine-readable file of
checked facts (live addresses, the old genesis copies to avoid, gotchas) that an AI helper can read. The
`llms.txt` idea (one plain file for language models) is the closest common pattern; we follow it with a Markdown
file and a JSON twin, and build only on this site's own checked lists, never on anything copied.

- `npm run ai-facts` (`tools/chain-memory/src/ai-facts.js`) makes `koinos-facts.json` (`koinos-ai-facts/1`) and
  `koinos-facts.md` next to the chain memory files. `scripts/build-site.js` makes them for every build, and the
  Pages build remakes them after each refresh, so the numbers follow the chain.
- Inputs: chain memory numbers and biggest code families (with the contract audit's names), the upgrade watch
  list's system contracts, the verified token list, the known contracts list, the ABI registry, and the
  hand-checked lessons in `tools/chain-memory/facts/gotchas.json`. Each lesson names the file in this repo that
  shows or tests it; the test fails if that file is missing.
- Text is cleaned (one line, no markup, bounded) because people paste the file into AI helpers.
- Upload cost lesson, measured: the BUN token's 64,350-byte code took 47.28 KOIN of Mana to upload on mainnet on
  2026-12-07, and the KOIN left on its sealed account can never be moved.
