# Wallet profile

## Item 169: Wallet profile

**Real-world use.** Carl, 2026-12-11: typing an address in the search box should open a profile card with the balance, liquidity positions, @names, contracts the wallet owns (with access to act on them), and whether it is a block producer. Actions only for the connected owner; everyone else read only.

**What exists (checked 2026-12-11).** Explorers (KoinosBlocks, Koiner) show an address's balances and history.
Kondor and Koin Vault show your own tokens. None puts pool shares, @names, the contracts a wallet runs and next steps
on one card. We build on our own tools' read code (portfolio, liquidity-positions, names, wallet-history).

**How it is built.** There is no on-chain index of who owns which contract, so contracts are found from the wallet's
own history: each contract it used whose code fingerprint is one of our templates is asked for its owner (fixed
decoding of the template's settings, never an ABI from the chain). Blocks a producer signs appear in its account
history, so the same read tells if it makes blocks; `site/health-board/producers.json` names the known pools. The
health board takes `?producer=<address>` and always shows that producer's card.
