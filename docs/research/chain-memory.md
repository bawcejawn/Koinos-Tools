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
