# Token logos

## Item 87: Token logos (part of the token list)

**Real-world use.** Wallets, swap sites and explorers show a blank circle for most Koinos tokens, because there is
no open, trusted logo list. People then pick the wrong token by its look, or a copycat puts up the real logo.

**What exists (checked 2026-12-11).** KoinDX's token list (github.com/koindx/token-list) has logo links for the
tokens KoinDX lists, chosen by KoinDX. Kondor and Koinos explorers keep their own small lists. None lets a token's
maker add a logo with proof that they made the token. We keep linking KoinDX's list as a source for the token list.

**How it is built.** A logo gets in only through a token profile (item 86) signed by the token's own address, which
on Koinos is the key that uploaded the contract, so nobody can add a logo to someone else's token. `npm run
token-profile -- add` checks the profile and rewrites `site/token-list/logos.json` plus one small file per logo
(`logos/<address>.png|jpg|webp`, never SVG, at most 24 KB), each with its SHA-256. `npm run token-logos -- --check`
runs in `npm test`, so the files always match the signed profiles. The token list page shows the logo only on the
token whose address it is listed under; a damaged list shows no logos. Wallets read the same file
(`tools/token-list/src/logo-list.js`, no dependencies).
