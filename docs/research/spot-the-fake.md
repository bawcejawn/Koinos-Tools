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
