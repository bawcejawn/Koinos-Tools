# Sponsor spots

## Item 151: Sponsor spots

**Real-world use.** Koinos projects want to be seen by people who use Koinos; Koinos Tools needs income that does
not sell anyone's data. One labelled spot, booked by the week and paid up front in KOIN, does both (Carl approved
paid sponsor spots and no ad networks on 2026-12-09).

**What exists (checked 2026-12-10).** Crypto ad networks (Coinzilla, A-ADS, Bitmedia and similar) pay per view or
click, track visitors and show whoever pays, scams included. Paid listings on explorers and token sites are booked by
email and paid off chain. On Koinos nothing like it exists.

**How it is built.** A project fills a GitHub issue form (name, one line, https link, 1 to 8 weeks). Carl reads it and
adds the label `sponsor-approved`; nothing shows before that. Each booking has a Pay me id made from its issue number
(`Sponsor` + base58), so its Pay me link carries the memo `pay:<id>` to the tip address. With each site update the
Pages build saves the approved issues (`gh api`, read only) and runs `npm run sponsor-spots`, which reads the tip
address's history on the public nodes and counts what arrived for each memo the way Pay me links does (reverted
transactions never count, a token tax is taken off). Bookings paid in full go in a queue: each starts the Monday (UTC)
after it was paid in full, or when the one before ends. The file `spots.json` holds only the name, line, link and
dates. `site/assets/sponsor-spot.js` shows the week's spot on Home and the token pages, labelled Sponsored, as text,
with `rel="sponsored noopener noreferrer"`; weeks with none show A Few Pools or Knode Games on the token pages,
labelled as ours. The box is drawn apart from every check, and the grading code never reads it (a test checks).
Honest limits: the price is one number for all weeks (null until Carl sets it: bookings closed); history is read back
120 days at most.
