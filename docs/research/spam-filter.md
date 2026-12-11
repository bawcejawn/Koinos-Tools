# Spam token filter

## Item 141: Spam token filter (part of the portfolio)

**Real-world use.** Scammers airdrop junk tokens named like ads ("Visit koinbonus.xyz", "Claim reward") or copies of
real tokens, hoping people visit the site or try to sell them. They clutter a wallet and look like money.

**What exists (checked 2026-12-11).** Kondor and KoinosScan show every token a wallet holds. On other chains,
wallets hide "spam" with server-side lists. Nothing for Koinos on docs.koinos.io/resources, npm or the GitHub
`koinos` topic.

**How it is built.** Fixed rules on public data, in `tools/portfolio/src/spam.js`: a token is junk only when it is not
verified and it is on our checked scam reports, copies a real token's name (the token list's look-alike check), has a
web address in its name or symbol, or uses bait words (claim, reward, free, visit...). The portfolio hides those rows
behind "Show hidden", and "Not junk" keeps a token in this browser (`koinos-tools.not-spam`, token addresses only).
The wallet history hides entries where junk tokens are all that arrived; the person's own buys and sends never hide.
