# Guided tour

## Item 127: Guided tour

**Real-world use.** Carl (2026-12-09): a 3 to 5 minute step-by-step guide that flips through the site, shows what is
possible and what to look out for, and gets a newcomer a wallet made and connected. Nothing forced: an extra option
next to the picture book.

**What exists (checked 2026-12-09).** Wallets onboard their own users (Kondor's set-up screens, KOIN Vault's passkey
sign-up), and docs.koinos.io has a developer quick start. Nothing in the Koinos community walks a newcomer through the
tools around the wallet. Our own picture book (sams-koinos-book.pages.dev) teaches the same ideas as a story on a
practice chain; the tour is the short version for the real site and links to the book rather than repeating it.

**How it is built.** Fixed text in `tools/site-tour/src/site-tour.js` (8 stops), so a test can check every link goes to a
live tool and the reading time stays a few minutes. The page has no network and no storage; the Connect stop reuses
the site's one wallet spot instead of asking a wallet itself, so the rules in `wallet.js` (addresses only, Disconnect)
apply unchanged. Links open in a new tab so the tour stays where the reader left it.
