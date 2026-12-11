# Bug bounty board

## Item 144: Bug bounty board

**Real-world use.** Koinos projects (pools, games, tokens) that want friendly people to find bugs before attackers do, and researchers who want to know a reward is real before they spend time.

**What exists (checked 2026-12-11).** Immunefi and HackerOne run paid bounty programs for big chains,
with triage teams. Koinos has none listed on docs.koinos.io/resources, npm or the GitHub `koinos` topic; projects
post rewards in chats. We build on our multisig (item 38) for holding reward money and the transaction explainer for payouts.

**How it is built.** The roadmap said "held in escrow", but we run no escrow and hold no money (A Few Pools owns
escrow, and a contract of ours would need its own audit). Instead each bounty names the address that holds its reward
money and the board reads that balance live: a bounty that is not funded says so. A list file on this site, added
by hand from GitLab issues, keeps junk out. Payouts carry their transaction id, so anyone can check them.
