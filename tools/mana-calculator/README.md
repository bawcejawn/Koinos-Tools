# Mana calculator

How much Mana a Koinos wallet has, what common actions really cost, and when it is full again.
Page: https://koinos-tools.pages.dev/mana-calculator/

Read only: it never asks for a wallet or a key, and never signs or sends anything.

## How Mana works (the rules this follows)

- Every transaction is paid in Mana. An account's most Mana equals its KOIN balance.
- Used Mana comes back in a straight line: an empty account is full again after 5 days
  (432,000,000 ms). `chain.get_account_rc` gives the Mana now.
- The mempool holds a pending transaction's whole Mana limit for 60 blocks (about 3 minutes);
  `mempool.get_reserved_account_rc` tells how much (see [koilib fixes](../koilib-fixes/)).
- Amounts are rc: 100,000,000 rc = 1 Mana, like KOIN's 8 decimals.

Source: [docs.koinos.io, Mana](https://docs.koinos.io/overview/mana). Idea for the gauge from
Carl's Knode Games Mana page (idea only; no code taken).

## What actions cost

Costs are not guessed: `npm run mana-costs` reads the receipts (`rc_used`) of the newest mainnet
blocks and sorts the transactions into plain kinds (send KOIN, send a token, approve, KoinDX,
other one-step and several-step app actions, contract uploads). It keeps up to 300 samples per
kind for 30 days and reports the middle value and the 90th percentile.

A job on the owner's computer runs it before each site update (read only, [docs/ops/data-refresh.md](../../docs/ops/data-refresh.md)) and
publishes `site/mana-calculator/data/costs.json` (format `koinos-mana-costs/1`). If that file is
missing, the page measures the newest 1,000 blocks from the browser.

## Files

| File | What it does |
|---|---|
| `src/mana.js` | The math: `gauge`, `waitFor`, `manaAfter`, `timesNow`, `timesPerDay`, `koinFor`, `parseAmount`, `formatAmount`, `formatWait`. |
| `src/chain.js` | Read-only JSON-RPC: `readAccount` (KOIN balance, Mana, held Mana; checks the address checksum), `readRecentTransactions`. |
| `src/costs.js` | `classify`, `samplesFrom`, `mergeSamples`, `summarize`, `validateCostsFile`. |
| `src/measure.js` | `measure`: costs from the first mainnet node that works. |
| `src/cli.js` | `npm run mana-costs -- [--out dir] [--previous url-or-file] [--blocks 3000] [--node url]`. |

No dependencies; everything but `cli.js` runs in the browser too.

## Tests

- `npm test` runs the fast tests in `test/`.
- `npm run test:mana-calculator` (needs Docker) makes real transfers and approvals on a local test
  chain, checks the measured costs against the blocks' receipts, then opens the page in a real
  browser with every mainnet call answered by the local chain.
