# Chain memory: prior art and plan

Written 2026-12-05, before the first whole-chain scan finished.

## Item 28: Chain memory

**What Carl asked for:** use the whole-chain scan from his own node as a lasting "memory" of
everything ever put on Koinos, in a form people, apps and his own Claude Code sessions can use,
and find new tools and resources in it.

**Prior art checked (GitHub topic `koinos`, Koinos docs, explorers):**

- **KoinosScan** and **[Koinos Blocks](https://github.com/joticajulian/koinosblocks)** (Julián
  González, open source) are block explorers: they show one block, transaction or address at a
  time. Neither publishes an open file of every contract, their shared code or their upgrade
  history. We link to KoinosScan for each contract instead of copying explorer features.
- **[koinos-system-contracts](https://github.com/koinos/koinos-system-contracts)**: the source of
  the system contracts (KOIN, VHP, governance, name service and others). Good candidates for source
  verification records, which then label them in chain memory automatically.
- **[koinos/koinos-docs](https://github.com/koinos/koinos-docs)**: describes `upload_contract`
  and its three `authorizes_*` overrides, which chain memory records for every upload.
- Nothing found that lists every contract with its code fingerprint. So this repo builds it, from
  data anyone can reproduce with a node and the read-only scanner.

**How it is built:** the scanner (`tools/token-list/src/chain-scan.js`) reads every block with
read-only calls and keeps every `upload_contract` with the sha256 of its bytecode (the same value
`get_contract_metadata` reports, checked on the local chain in CI). `tools/chain-memory` turns the
scan into small files and labels them from the token list and source verification records.

**Next, once the first scan is in:**

1. Publish it, then add tokens not yet in the token list to its tiers.
2. A free weekly GitHub job that reads only new blocks after `scannedTo` (minutes, not hours).
3. A short findings report: the biggest unnamed code families, contracts that approve their own
   upgrades, recently changed code, and which planned tools (upgrade transparency, ABI registry,
   wallet scanner, token holders) the data already feeds.
