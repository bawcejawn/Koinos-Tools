# Spot the fake

## Item 119: Spot the fake

**Real-world use.** The first game in the new Play group (Carl, 2026-12-08: "really looking forward to the games").
Two minutes, ten rounds, pick the real one of two. Each round is a trick real scammers use, and explains it after.

**What exists (checked 2026-12-08).** Phishing quizzes exist for email and websites (Google's and others), but none
uses real Koinos tokens or addresses. Our token list and chain memory already hold the real same-name tokens (4 BTC,
4 ETH, 7 TEST, four VHP, ...), so the game builds on those.

**How it is built.**
- `tools/spot-the-fake/src/spot-the-fake.js`: `makeRounds({ tokenList, sameNames, seed })`. There are four kinds of round:
  - **token**: a verified token against a real same-name copy from `same-names.json` or `lookalikes`. The clue gives the real address.
  - **address**: a poisoned address with the same first and last 5 letters.
  - **name**: an @name with one swapped letter.
  - **website**: a real site from the token list or the book's links, against a copy.
- A seeded random source (mulberry32) makes "today's ten" the same for everyone (seed = UTC date). `?seed=` replays a set.
- The page reads only this site's token list files. There is no node, no wallet and nothing saved. Saving a score on chain
  comes with the game kit (item 112).

## Item 163: Scam text quiz

**Real-world use.** Most scams that reach families are not crypto: a parcel fee text, a fake bank alert, "Hi Mum, new
number", a prize you never entered. Older relatives are the usual target. A quick quiz played together teaches the
few signs that stop most of them.

**What exists (checked 2026-12-10).** Banks and consumer groups publish phishing quizzes, mostly for email, and
Google's phishing quiz covers emails only. None mixes texts, emails and DMs with real messages in between, and none
leads on to the Koinos version.

**What we built.** An everyday edition on the Spot the fake page (`tools/spot-the-fake/src/everyday.js`; open it with
`?mode=everyday`). Ten made-up messages, one at a time: scam or real? Every ten has 2 to 4 real messages, so "always
say scam" never gets 10 of 10. Each answer names the warning sign and what to do instead. The messages are written
for the game: senders are plain words ("Your bank", "Parcel service"), never a real company (a test checks well-known
names), phone numbers come from the ranges set aside for fiction (555-01xx, +44 7700 900xxx), and links are shown as
plain text, never as something to open. Nothing is loaded or saved; the share line has its own name and link.
