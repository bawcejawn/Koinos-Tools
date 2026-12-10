# Weekly challenge

## Item 117: Weekly challenge

**Real-world use.** A shared goal gives the community a reason to come back each week and try one more thing on
chain (an @name, a swap on A Few Pools, a payment), and shows newcomers that the chain is in use.

**What exists (checked 2026-12-09).** No community goal tracker for Koinos was found (official repos,
docs.koinos.io/resources, npm, GitHub topic `koinos`). Knode Games has its own games; we copy nothing from it.

**How it is built.** The roadmap idea was "500 wallets saying gm". Counting a gm needs a contract on mainnet (the game
kit, not uploaded yet), so this version counts what the chain already records: wallets, transactions and calls to
well-known contracts, from This week on Koinos's file. No new chain reads, no contract, nothing to sign. The target is
fixed once a week from last week (+10%) so it is fair and never moves; a gm goal can be added once the game kit is on
mainnet.
