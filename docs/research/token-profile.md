# Token profile page

## Item 86: Token profile page

**Real-world use.** A token's team wants one page people can trust for its real website, X, Telegram and Discord, and
its logo. A holder who sees a link in a chat wants to check it is the real one before clicking.

**What exists (checked 2026-12-11).** Wallets and explorers show a token's name and symbol from the contract, and some
keep their own logo lists by hand (by request to that team). Our token list marks verified tokens, and Official links
checks known project sites. Nothing let a token's owner publish its own links and logo with a proof anyone can check.
We build on our own wallet proof (item 57): the same "sign message" in Kondor, the same signer check.

**How it is built.**
- On Koinos a contract's address is the account that uploaded it. So the profile must be signed by the token's own
  address: whoever holds the token's upload key. A profile signed by any other wallet is refused. A token whose upload
  key is lost can't have a profile here: that is on purpose, nobody else can claim it.
- The signed message is plain text with a fixed first and last line (never a transaction): token, name, about, up to
  six https links, the logo's SHA-256, the time. Kondor shows it before signing; the page asks only for that.
- Logos: PNG, JPEG or WebP, under 24 KB, checked by their first bytes, kept inside the profile and drawn on a canvas
  from the checked bytes (`createImageBitmap`), so the site's strict CSP needs no `data:` or `blob:` pictures. Never SVG (it can carry scripts) and never a link to another site (that would
  tell the other site who looks).
- Sharing: the whole profile goes after the # of a link, which browsers never send to a server. Listing: the owner
  opens a GitHub issue (form `token-profile.yml`) with the link; `npm run token-profile -- add "<link>"` checks it and
  adds it to `site/token-profile/profiles.json`. The page checks every listed profile again in the browser on load.
- A profile is not a grade: the page links the token's report card, holders, contract safety and pools next to it.
- Item 87 (token logos) can reuse these signed logos for the token list.
