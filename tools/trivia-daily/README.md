# Koinos trivia daily

Five quick questions about Koinos each day, the same five for everyone, each with a one-line why and its source.
Page: https://koinos-tools.pages.dev/trivia-daily/

## How it works

- `src/trivia-daily.js`: the question bank (`QUESTIONS`), each with one right answer, three wrong ones, a why, and
  a source (a file in this repo or a public page). `todaysQuestions(ms)` gives the five for a UTC day,
  the same for everyone: it deals the whole bank out before any question comes back. `dayQuestions(seed)` is a random five. `result()` makes the score and the share text.
- It reads nothing from a node, signs nothing. Today's answers are kept in this browser only (`site/assets/play.js`), so today's
  five are played once and a streak can grow. The seeded random source is shared with Spot the fake.
- Add a question at the end of `QUESTIONS` with a new id and a source that shows the fact; the tests check it.

## Tests

- `npm test`: the bank and the pick (`test/trivia-daily.test.js`) and the page's safety checks (`test/site.test.js`).
- `npm run test:trivia-daily` (Playwright's Chromium): the page in a real browser; every request outside the site is blocked.
