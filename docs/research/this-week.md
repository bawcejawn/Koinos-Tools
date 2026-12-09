# This week on Koinos

## Item 108: This week on Koinos

**Real-world use.** Anyone who wants to know how Koinos is doing this week: how many transactions and active
wallets, which apps people use, which Koinos Fund proposals get paid next, and where trading happens. It started
as the "This week" page on A Few Pools; Carl moved it here on 2026-12-07 because it is about the whole chain,
not one app.

**What exists (checked 2026-12-08).** Explorers (KoinosScan, koinosblocks) show single blocks, transactions and
addresses, not a week's summary. The Koinos Fund System site (kfs.koinscan.com, run by Armana) shows proposals and
votes; we link each proposal there to vote. KoinDX's API gives all-time pair totals. Nothing put these together
in one weekly page. New contracts already have their own tool here (New on Koinos), so this page only counts them
and links there.

**How it is built.** The Pages build already runs every 30 minutes, so the update is one more step in it (no new
workflow). Each run reads only the blocks since the last one, from the copy the site published last time, so a run
takes seconds once caught up. The fund budget follows the fund's rule (at most twice what came in since the last
payout), with the balance on payout day estimated the way kfs.koinscan.com does. Votes are raw total / 1e8 / 20
(weights count 5% steps), which matched kfs.koinscan.com exactly.
