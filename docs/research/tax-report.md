# Yearly tax report

## Item 79: Yearly tax report

**Real-world use.** Anyone who swapped, produced blocks or got airdrops on Koinos and must report it. Koinly, CoinTracker and similar apps price KOIN but cannot read a Koinos wallet, so people copy trades by hand or skip them.

**What exists (checked 2026-12-11).** No Koinos tax exporter was found on docs.koinos.io/resources,
npm or the GitHub `koinos` topic. Koinly lists KOIN as a coin but has no Koinos wallet import, only its generic
"Koinly universal format" CSV, which this tool writes (column names from Koinly's public template). We build on our own
wallet history reader (item 28) instead of a new one.

**How it is built.** The page reads the wallet's account history newest first, page by page, until it passes the
start of the year (UTC), and keeps that year's entries (at most 5,000; the page says when it stopped). Wallet history's
own describer turns each entry into plain events; `taxRows` maps them to Koinly labels (trade, mining, cost,
airdrop, withdrawal, deposit). No dollar prices are added: a tax app prices each row from its own price history,
which is better than a pool price we would guess. Two files: the Koinly file and a plain spreadsheet with a note
column. Everything is made in the browser; nothing is uploaded. Koinos only, per Carl.
